"""
Direct Public ATS & Career Portal Scraper (Zero-Cost / No Apify dependency).

Fetches freshly posted jobs directly from public Greenhouse, Lever, and Ashby
company job boards, normalizing each listing into `NormalizedJob` with
direct company application URLs (`isDirectApply=True`, `isEasyApply=False`).
"""

import html
import logging
import os
import re
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone as dt_timezone
from typing import Dict, Iterable, List, Optional, Tuple

import requests
from django.utils import timezone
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
)

DEFAULT_LEVER_SLUGS = (
    'palantir', 'zoox', 'plaid', 'benchling', 'webflow',
)

DEFAULT_ASHBY_SLUGS = (
    'openai', 'ramp', 'notion', 'replit', 'vanta', 'linear',
)

HTTP_TIMEOUT = 6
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
    if timezone.is_naive(dt):
        dt = timezone.make_aware(dt, dt_timezone.utc)
    return dt


def _parse_epoch_ms(ms_val) -> Optional[datetime]:
    if not ms_val:
        return None
    try:
        return datetime.fromtimestamp(float(ms_val) / 1000.0, tz=dt_timezone.utc)
    except (TypeError, ValueError, OSError):
        return None


def _is_us_or_remote_location(location: str) -> bool:
    """Keep US-based or Remote roles, skip obviously non-US locations."""
    loc = (location or '').lower()
    if not loc or 'remote' in loc or 'united states' in loc or ', us' in loc or 'usa' in loc:
        return True
    # Common 2-letter US state suffix like ", CA" or ", NY" or "(NY)"
    if re.search(r',\s*(?:al|ak|az|ar|ca|co|ct|de|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy|dc)\b', loc):
        return True
    non_us_markers = (
        'london', 'uk', 'united kingdom', 'canada', 'toronto', 'vancouver',
        'montreal', 'berlin', 'germany', 'france', 'paris', 'india', 'bangalore',
        'bengaluru', 'hyderabad', 'dublin', 'ireland', 'singapore', 'tokyo',
        'sydney', 'australia', 'brazil', 'mexico', 'poland', 'spain', 'netherlands',
        'amsterdam', 'tel aviv', 'israel', 'emea', 'apac', 'latam',
    )
    if any(m in loc for m in non_us_markers):
        return False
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
    if not raw:
        return list(defaults)
    custom = [s.strip().lower() for s in raw.split(',') if s.strip()]
    seen = set()
    merged = []
    for s in list(defaults) + custom:
        if s not in seen:
            seen.add(s)
            merged.append(s)
    return merged


def _fetch_greenhouse_board(slug: str, cutoff_dt: datetime) -> List[Dict]:
    url = f'https://boards-api.greenhouse.io/v1/boards/{slug}/jobs?content=true'
    resp = requests.get(url, timeout=HTTP_TIMEOUT)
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
        if not _is_us_or_remote_location(loc):
            continue
        posted = _parse_iso_dt(item.get('updated_at'))
        if posted and posted < cutoff_dt:
            continue
        abs_url = (item.get('absolute_url') or '').strip()
        if not abs_url:
            continue
        results.append({
            'external_id': str(item.get('id') or abs_url),
            'title': title,
            'company': company,
            'location': loc or 'United States',
            'posted_at': posted,
            'apply_url': abs_url,
            'description': _strip_html(item.get('content')),
            'work_mode': _infer_work_mode(loc),
            'platform': 'greenhouse',
        })
    return results


def _fetch_lever_board(slug: str, cutoff_dt: datetime) -> List[Dict]:
    url = f'https://api.lever.co/v0/postings/{slug}?mode=json'
    resp = requests.get(url, timeout=HTTP_TIMEOUT)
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
        if not _is_us_or_remote_location(loc):
            continue
        posted = _parse_epoch_ms(item.get('createdAt'))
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
    resp = requests.get(url, timeout=HTTP_TIMEOUT)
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
        if not _is_us_or_remote_location(loc):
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


def _safe_fetch(fn, slug: str, cutoff_dt: datetime) -> List[Dict]:
    try:
        return fn(slug, cutoff_dt)
    except Exception as exc:
        logger.debug(f"[ATS Direct] {fn.__name__}({slug}) skipped: {exc}")
        return []


def fetch_direct_ats_jobs(
    target_roles: Iterable[str],
    freshness_days: int = 3,
    limit_per_role: int = 20,
) -> Dict[str, List[NormalizedJob]]:
    """
    Fetches public ATS job boards once and matches active listings against
    `target_roles` using `title_matches_role`. Returns `{role: [NormalizedJob, ...]}`.
    """
    roles_list = [r for r in target_roles if (r or '').strip()]
    results_by_role: Dict[str, List[NormalizedJob]] = {r: [] for r in roles_list}
    if not roles_list:
        return results_by_role

    cutoff_dt = timezone.now() - timedelta(days=max(1, freshness_days))
    gh_slugs = _get_configured_slugs('ATS_DIRECT_GREENHOUSE_SLUGS', DEFAULT_GREENHOUSE_SLUGS)
    lever_slugs = _get_configured_slugs('ATS_DIRECT_LEVER_SLUGS', DEFAULT_LEVER_SLUGS)
    ashby_slugs = _get_configured_slugs('ATS_DIRECT_ASHBY_SLUGS', DEFAULT_ASHBY_SLUGS)

    tasks = (
        [(_fetch_greenhouse_board, s) for s in gh_slugs]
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

    logger.info(f"[ATS Direct] Fetched {len(raw_listings)} fresh US/remote ATS listings across {len(tasks)} boards")

    for raw in raw_listings:
        title = raw['title']
        matched_role = None
        for role in roles_list:
            if len(results_by_role[role]) >= limit_per_role:
                continue
            if title_matches_role(title, role):
                matched_role = role
                break
        if not matched_role:
            continue

        url_info = resolve_application_urls(
            raw['apply_url'],
            direct_url=raw['apply_url'],
            easy_apply=False,
        )
        safe_title = title[:300]
        safe_company = raw['company'][:255]
        loc = parse_location(raw['location'])
        city = loc.get('city')
        state = loc.get('state')
        state_code = loc.get('stateCode')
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
            postingDate=raw['posted_at'],
            portalUrl=url_info['portal_url'],
            directApplyUrl=url_info['direct_apply_url'],
            isEasyApply=url_info['is_easy_apply'],
            isDirectApply=url_info['is_direct_apply'],
        )
        results_by_role[matched_role].append(normalized)

    return results_by_role
