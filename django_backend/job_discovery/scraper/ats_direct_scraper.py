"""
Direct Public ATS & Remote Job Board Scraper (Zero-Cost / No Apify dependency).

Fetches freshly posted US/remote jobs directly from:
  - Public Greenhouse, Lever, and Ashby company ATS boards
  - Remotive and Himalayas public JSON job feeds
Matches against target roles first before fetching Greenhouse detail pages so
runs complete in a few seconds with zero Apify billing.
"""

import html
import logging
import os
import re
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone as dt_timezone
from typing import Dict, Iterable, List, Optional, Tuple

import requests
from django.conf import settings
from django.utils.dateparse import parse_datetime

from ..matcher.normalize_company import normalize_company
from .job_parser import NormalizedJob
from .location_parser import parse_location
from .parser_utils import make_content_hash, resolve_application_urls, title_matches_role

logger = logging.getLogger(__name__)

DEFAULT_GREENHOUSE_SLUGS = (
    'stripe', 'databricks', 'airbnb', 'figma', 'gitlab', 'datadog',
    'scaleai', 'coinbase', 'doordash', 'instacart', 'pinterest', 'roblox',
    'gusto', 'plaid', 'affirm', 'chime', 'reddit', 'robinhood', 'waymo',
    'anthropic', 'openai', 'brex', 'notion', 'linear', 'vercel',
    'workday', 'toast', 'hubspot', 'cloudflare', 'elastic', 'okta',
)

DEFAULT_LEVER_SLUGS = (
    'palantir', 'zoox', 'plaid', 'benchling', 'webflow',
)

DEFAULT_ASHBY_SLUGS = (
    'openai', 'ramp', 'notion', 'replit', 'vanta', 'linear',
)

HTTP_TIMEOUT = 10
HTTP_HEADERS = {'User-Agent': 'HyrindJobDiscovery/1.0'}
_TAG_RE = re.compile(r'<[^>]+>')
_WHITESPACE_RE = re.compile(r'\s+')


def _strip_html(raw: Optional[str]) -> str:
    if not raw:
        return ''
    unescaped = html.unescape(raw)
    text = _TAG_RE.sub(' ', unescaped)
    return _WHITESPACE_RE.sub(' ', text).strip()


def _parse_iso_dt(raw: Optional[str]) -> Optional[datetime]:
    if not raw:
        return None
    dt = parse_datetime(str(raw))
    if dt is None:
        return None
    if dt.tzinfo is None or dt.tzinfo.utcoffset(dt) is None:
        return dt.replace(tzinfo=dt_timezone.utc)
    return dt.astimezone(dt_timezone.utc)


def _parse_epoch(val) -> Optional[datetime]:
    if not val:
        return None
    try:
        num = float(val)
        # Milliseconds vs seconds heuristic (> 1e11 => ms)
        if num > 1e11:
            num /= 1000.0
        return datetime.fromtimestamp(num, tz=dt_timezone.utc)
    except (TypeError, ValueError, OSError):
        return None


def _is_us_or_remote_location(location: str, title: str = '') -> bool:
    """Keep US-based or Remote roles, skip obviously non-US locations or titles."""
    loc = (location or '').lower()
    combined = f"{loc} {(title or '').lower()}"
    non_us_markers = (
        'london', 'uk', 'united kingdom', 'canada', 'toronto', 'vancouver',
        'montreal', 'berlin', 'germany', 'france', 'paris', 'india', 'bangalore',
        'bengaluru', 'hyderabad', 'dublin', 'ireland', 'singapore', 'tokyo',
        'sydney', 'australia', 'brazil', 'mexico', 'poland', 'spain', 'netherlands',
        'amsterdam', 'tel aviv', 'israel', 'emea', 'apac', 'latam', 'europe',
        'canada only', 'uk only', 'europe only', 'emea only', 'apac only', 'latam only',
    )
    if any(re.search(rf'\b{re.escape(m)}\b', combined) for m in non_us_markers):
        return False
    if not loc or any(k in loc for k in ('remote', 'united states', ', us', 'usa', 'worldwide', 'anywhere')):
        return True
    if re.search(r',\s*(?:al|ak|az|ar|ca|co|ct|de|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy|dc)\b', loc):
        return True
    return True


def _infer_work_mode(location: str, is_remote: bool = False) -> str:
    loc = (location or '').lower()
    if is_remote or 'remote' in loc:
        return 'remote'
    if 'hybrid' in loc:
        return 'hybrid'
    return 'onsite'


def _get_configured_slugs(env_key: str, defaults: Tuple[str, ...]) -> List[str]:
    raw = os.getenv(env_key, '').strip()
    base = [s.lower() for s in defaults]
    if not raw:
        return list(dict.fromkeys(base))
    custom = [s.strip().lower() for s in raw.split(',') if s.strip()]
    return list(dict.fromkeys(base + custom))


def _fetch_greenhouse_job_content(slug: str, job_id) -> str:
    """Lazy-fetches full HTML description only for title-matched Greenhouse jobs."""
    if not job_id:
        return ''
    try:
        resp = requests.get(
            f'https://boards-api.greenhouse.io/v1/boards/{slug}/jobs/{job_id}',
            headers=HTTP_HEADERS,
            timeout=6,
        )
        if resp.status_code == 200:
            return _strip_html(resp.json().get('content'))
    except Exception:
        pass
    return ''


def _fetch_greenhouse_board(slug: str, cutoff_dt: datetime) -> List[Dict]:
    # Fetch lightweight index without ?content=true so boards respond in <1s
    url = f'https://boards-api.greenhouse.io/v1/boards/{slug}/jobs'
    resp = requests.get(url, headers=HTTP_HEADERS, timeout=HTTP_TIMEOUT)
    if resp.status_code != 200:
        return []
    jobs = resp.json().get('jobs') or []
    company = slug.replace('-', ' ').title()
    results = []
    for item in jobs:
        title = (item.get('title') or '').strip()
        if not title:
            continue
        loc = ((item.get('location') or {}).get('name') or '').strip()
        if not _is_us_or_remote_location(loc, title):
            continue
        posted = _parse_iso_dt(item.get('updated_at')) or _parse_iso_dt(item.get('first_published'))
        if posted and posted < cutoff_dt:
            continue
        abs_url = (item.get('absolute_url') or '').strip()
        if not abs_url:
            continue
        results.append({
            'external_id': str(item.get('id') or abs_url),
            'gh_slug': slug,
            'gh_job_id': item.get('id'),
            'title': title,
            'company': company,
            'location': loc or 'United States',
            'posted_at': posted,
            'apply_url': abs_url,
            'description': '',
            'work_mode': _infer_work_mode(loc),
            'platform': 'greenhouse',
        })
    return results


def _fetch_lever_board(slug: str, cutoff_dt: datetime) -> List[Dict]:
    url = f'https://api.lever.co/v0/postings/{slug}?mode=json'
    resp = requests.get(url, headers=HTTP_HEADERS, timeout=HTTP_TIMEOUT)
    if resp.status_code != 200:
        return []
    jobs = resp.json()
    if not isinstance(jobs, list):
        return []
    company = slug.replace('-', ' ').title()
    results = []
    for item in jobs:
        title = (item.get('text') or '').strip()
        if not title:
            continue
        cats = item.get('categories') or {}
        loc = (cats.get('location') or '').strip()
        workplace = (item.get('workplaceType') or '').lower()
        if not _is_us_or_remote_location(loc, title=title):
            continue
        posted = _parse_epoch(item.get('createdAt'))
        if posted and posted < cutoff_dt:
            continue
        apply_url = (item.get('applyUrl') or item.get('hostedUrl') or '').strip()
        if not apply_url:
            continue
        results.append({
            'external_id': str(item.get('id') or apply_url),
            'title': title,
            'company': company,
            'location': loc or 'United States',
            'posted_at': posted,
            'apply_url': apply_url,
            'description': _strip_html(item.get('descriptionPlain') or item.get('description')),
            'work_mode': _infer_work_mode(loc, is_remote=(workplace == 'remote')),
            'platform': 'lever',
        })
    return results


def _fetch_ashby_board(slug: str, cutoff_dt: datetime) -> List[Dict]:
    url = f'https://api.ashbyhq.com/posting-api/job-board/{slug}'
    resp = requests.get(url, headers=HTTP_HEADERS, timeout=HTTP_TIMEOUT)
    if resp.status_code != 200:
        return []
    jobs = resp.json().get('jobs') or []
    company = slug.replace('-', ' ').title()
    results = []
    for item in jobs:
        if item.get('isListed') is False:
            continue
        title = (item.get('title') or '').strip()
        if not title:
            continue
        loc = (item.get('location') or '').strip()
        is_remote = bool(item.get('isRemote'))
        if not _is_us_or_remote_location(loc, title=title):
            continue
        posted = _parse_iso_dt(item.get('publishedAt'))
        if posted and posted < cutoff_dt:
            continue
        apply_url = (item.get('applyUrl') or item.get('jobUrl') or '').strip()
        if not apply_url:
            continue
        results.append({
            'external_id': str(item.get('id') or apply_url),
            'title': title,
            'company': company,
            'location': loc or 'United States',
            'posted_at': posted,
            'apply_url': apply_url,
            'description': _strip_html(item.get('descriptionPlain') or item.get('descriptionHtml')),
            'work_mode': _infer_work_mode(loc, is_remote=is_remote),
            'platform': 'ashby',
        })
    return results


def _fetch_remotive_feed(_slug: str, cutoff_dt: datetime) -> List[Dict]:
    resp = requests.get('https://remotive.com/api/remote-jobs?limit=150', headers=HTTP_HEADERS, timeout=HTTP_TIMEOUT)
    if resp.status_code != 200:
        return []
    jobs = resp.json().get('jobs') or []
    results = []
    for item in jobs:
        title = (item.get('title') or '').strip()
        company = (item.get('company_name') or '').strip()
        apply_url = (item.get('url') or '').strip()
        if not title or not company or not apply_url:
            continue
        loc = (item.get('candidate_required_location') or 'Remote').strip()
        if not _is_us_or_remote_location(loc, title=title):
            continue
        posted = _parse_iso_dt(item.get('publication_date'))
        if posted and posted < cutoff_dt:
            continue
        results.append({
            'external_id': str(item.get('id') or apply_url),
            'title': title,
            'company': company,
            'location': loc,
            'posted_at': posted,
            'apply_url': apply_url,
            'description': _strip_html(item.get('description')),
            'work_mode': 'remote',
            'platform': 'remotive',
        })
    return results


def _fetch_himalayas_feed(_slug: str, cutoff_dt: datetime) -> List[Dict]:
    resp = requests.get('https://himalayas.app/jobs/api?limit=100', headers=HTTP_HEADERS, timeout=HTTP_TIMEOUT)
    if resp.status_code != 200:
        return []
    jobs = resp.json().get('jobs') or []
    results = []
    for item in jobs:
        title = (item.get('title') or '').strip()
        company = (item.get('companyName') or '').strip()
        apply_url = (item.get('applicationLink') or item.get('guid') or '').strip()
        if not title or not company or not apply_url:
            continue
        locs = item.get('locationRestrictions') or []
        loc = ', '.join(locs) if isinstance(locs, list) and locs else 'Remote'
        if not _is_us_or_remote_location(loc, title=title):
            continue
        posted = _parse_epoch(item.get('pubDate'))
        if posted and posted < cutoff_dt:
            continue
        results.append({
            'external_id': str(item.get('guid') or apply_url),
            'title': title,
            'company': company,
            'location': loc,
            'posted_at': posted,
            'apply_url': apply_url,
            'description': _strip_html(item.get('description') or item.get('excerpt')),
            'work_mode': 'remote',
            'platform': 'himalayas',
        })
    return results


def _safe_fetch(fn, slug: str, cutoff_dt: datetime) -> List[Dict]:
    try:
        return fn(slug, cutoff_dt)
    except requests.RequestException as exc:
        logger.debug(f"[ATS Direct] {fn.__name__}({slug}) network skip: {exc}")
        return []
    except Exception as exc:
        logger.warning(f"[ATS Direct] {fn.__name__}({slug}) error: {exc}")
        return []


def fetch_direct_ats_jobs(
    target_roles: Iterable[str],
    freshness_days: int = 3,
    limit_per_role: int = 20,
) -> Dict[str, List[NormalizedJob]]:
    """
    Fetches public ATS job boards & remote feeds once and matches active listings against
    `target_roles` using `title_matches_role`. Returns `{role: [NormalizedJob, ...]}`.
    """
    roles_list = [r for r in target_roles if (r or '').strip()]
    results_by_role: Dict[str, List[NormalizedJob]] = {r: [] for r in roles_list}
    if not roles_list:
        return results_by_role

    raw_ats_days = os.getenv('ATS_DIRECT_FRESHNESS_DAYS', '14').strip()
    ats_window = int(raw_ats_days) if raw_ats_days.isdigit() else 14
    effective_days = max(freshness_days, ats_window)
    cutoff_dt = datetime.now(dt_timezone.utc) - timedelta(days=effective_days)

    gh_slugs = _get_configured_slugs('ATS_DIRECT_GREENHOUSE_SLUGS', DEFAULT_GREENHOUSE_SLUGS)
    lever_slugs = _get_configured_slugs('ATS_DIRECT_LEVER_SLUGS', DEFAULT_LEVER_SLUGS)
    ashby_slugs = _get_configured_slugs('ATS_DIRECT_ASHBY_SLUGS', DEFAULT_ASHBY_SLUGS)

    tasks = (
        [(_fetch_remotive_feed, 'remotive'), (_fetch_himalayas_feed, 'himalayas')]
        + [(_fetch_greenhouse_board, s) for s in gh_slugs]
        + [(_fetch_lever_board, s) for s in lever_slugs]
        + [(_fetch_ashby_board, s) for s in ashby_slugs]
    )

    raw_listings: List[Dict] = []
    with ThreadPoolExecutor(max_workers=8) as pool:
        futures = [pool.submit(_safe_fetch, fn, slug, cutoff_dt) for fn, slug in tasks]
        for fut in as_completed(futures):
            try:
                raw_listings.extend(fut.result() or [])
            except Exception:
                pass

    logger.info(f"[ATS Direct] Fetched {len(raw_listings)} fresh US/remote ATS listings across {len(tasks)} sources")

    matched_pairs: List[Tuple[str, Dict]] = []
    for raw in raw_listings:
        title = raw['title']
        for role in roles_list:
            if sum(1 for r, _ in matched_pairs if r == role) >= limit_per_role:
                continue
            if title_matches_role(title, role):
                matched_pairs.append((role, raw))
                break

    # Fetch Greenhouse HTML descriptions in parallel only for title-matched items
    gh_to_enrich = [raw for _, raw in matched_pairs if raw.get('gh_slug') and raw.get('gh_job_id') and not raw.get('description')]
    if gh_to_enrich:
        with ThreadPoolExecutor(max_workers=6) as detail_pool:
            future_map = {
                detail_pool.submit(_fetch_greenhouse_job_content, raw['gh_slug'], raw['gh_job_id']): raw
                for raw in gh_to_enrich[:40]
            }
            for fut in as_completed(future_map):
                raw_obj = future_map[fut]
                try:
                    desc = fut.result()
                    if desc:
                        raw_obj['description'] = desc
                except Exception:
                    pass

    for matched_role, raw in matched_pairs:
        url_info = resolve_application_urls(
            raw['apply_url'],
            direct_url=raw['apply_url'],
            easy_apply=False,
        )
        safe_title = raw['title'][:300]
        safe_company = raw['company'][:255]
        loc = parse_location(raw['location'])
        city = getattr(loc, 'city', None)
        state = getattr(loc, 'state', None)
        state_code = getattr(loc, 'stateCode', None)
        posting_dt = raw['posted_at']
        if posting_dt is not None and not getattr(settings, 'USE_TZ', False):
            posting_dt = posting_dt.replace(tzinfo=None)

        normalized = NormalizedJob(
            jobId=f"{raw['platform']}:{raw['external_id']}"[:255],
            contentHash=make_content_hash(safe_title, safe_company, city, state_code),
            title=safe_title,
            companyName=safe_company,
            companyNameNorm=normalize_company(safe_company) or safe_company.lower(),
            jobUrl=url_info['job_url'],
            jobDescription=raw['description'] or safe_title,
            locationRaw=raw['location'][:300],
            city=city,
            state=state,
            stateCode=state_code,
            isRemote=(raw['work_mode'] == 'remote'),
            isHybrid=(raw['work_mode'] == 'hybrid'),
            salaryMin=None,
            salaryMax=None,
            salaryPeriod=None,
            salaryPresent=False,
            employmentType='full-time',
            source='ats_direct',
            postingDate=posting_dt,
            portalUrl=url_info['portal_url'],
            directApplyUrl=url_info['direct_apply_url'],
            isEasyApply=url_info['is_easy_apply'],
            isDirectApply=url_info['is_direct_apply'],
        )
        results_by_role[matched_role].append(normalized)

    return results_by_role
