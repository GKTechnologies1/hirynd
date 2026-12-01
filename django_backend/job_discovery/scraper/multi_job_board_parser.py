from __future__ import annotations

from ..config.constants import SUPPORTED_SITES
from ..core.jscompat import js_number, js_or, js_round, js_string, truthy
from ..matcher.normalize_company import normalize_company
from .job_parser import NormalizedJob, get
from .location_parser import parse_location
from .parser_utils import make_content_hash, normalize_employment_type, parse_date, resolve_application_urls


def parse_multi_job_board_row(raw, source: str) -> NormalizedJob | None:
    """
    One row from flash_scraper/multi-jobboard-scraper (LinkedIn, Indeed, Glassdoor and the
    remote boards). Every row has the same fixed columns; a missing value is null.
    """
    title = get(raw, 'title')
    company = get(raw, 'company')
    if not truthy(title) or not truthy(company):
        return None

    urls = resolve_application_urls(
        board_url=get(raw, 'job_url'),
        direct_url=get(raw, 'job_url_direct'),
        easy_apply=bool(get(raw, 'easy_apply')),
    )
    job_url = urls['job_url']
    native_id = js_or(get(raw, 'id'), job_url, f'{js_string(title)}-{js_string(company)}')
    loc = parse_location(get(raw, 'location'))

    salary_min = js_round(js_number(get(raw, 'salary_min'))) if get(raw, 'salary_min') is not None else None
    salary_max = js_round(js_number(get(raw, 'salary_max'))) if get(raw, 'salary_max') is not None else None
    salary_present = salary_min is not None or salary_max is not None

    site_raw = str(get(raw, 'site') or get(raw, 'source') or source).strip().lower()
    if 'linkedin' in site_raw:
        resolved_source = 'linkedin'
    elif 'indeed' in site_raw:
        resolved_source = 'indeed'
    elif 'glassdoor' in site_raw:
        resolved_source = 'glassdoor'
    elif 'dice' in site_raw:
        resolved_source = 'dice'
    elif site_raw:
        matched_supported = next((s for s in SUPPORTED_SITES if s in site_raw), None)
        resolved_source = matched_supported or site_raw.replace(' ', '_').replace('-', '_')
    else:
        resolved_source = source

    return NormalizedJob(
        jobId=f'{resolved_source}_{js_string(native_id)}',
        contentHash=make_content_hash(js_string(title), js_string(company), loc.city, loc.stateCode),
        title=js_string(title)[:300],
        companyName=js_string(company)[:255],
        companyNameNorm=normalize_company(company),
        jobUrl=job_url,
        portalUrl=urls['portal_url'],
        directApplyUrl=urls['direct_apply_url'],
        isEasyApply=urls['is_easy_apply'],
        isDirectApply=urls['is_direct_apply'],
        jobDescription=js_or(get(raw, 'description'), None),
        locationRaw=js_or(get(raw, 'location'), None),
        city=loc.city,
        state=loc.state,
        stateCode=loc.stateCode,
        isRemote=get(raw, 'is_remote') is True or loc.isRemote,
        # Only Indeed sends work_from_home_type; other boards fall back to the location text.
        isHybrid=get(raw, 'work_from_home_type') == 'Hybrid' or loc.isHybrid,
        salaryMin=salary_min,
        salaryMax=salary_max,
        salaryPeriod=js_or(get(raw, 'salary_interval'), 'yearly') if salary_present else None,
        salaryPresent=salary_present,
        employmentType=normalize_employment_type(get(raw, 'job_type')),
        source=resolved_source,
        postingDate=js_or(parse_date(get(raw, 'date_posted')), parse_date(get(raw, 'first_seen_on_board'))),
    )
