"""Helpers shared by the board parsers."""
from __future__ import annotations

import hashlib
import re
from urllib.parse import urlparse

from ..core import conf
from ..core.jscompat import is_finite, js_number, js_or, js_round, js_string, js_trim, jsre, parse_js_date, truthy, unique

BOARD_AGGREGATOR_DOMAINS = (
    'linkedin.com',
    'indeed.com',
    'glassdoor.com',
    'dice.com',
    'ziprecruiter.com',
    'monster.com',
    'careerbuilder.com',
    'jobright.ai',
    'simplyhired.com',
)


def _normalize_http_url(url) -> str | None:
    """Returns cleaned https URL or None if empty."""
    if not truthy(url):
        return None
    s = str(url).strip()
    if not s:
        return None
    if not (s.startswith('http://') or s.startswith('https://')):
        s = 'https://' + s
    return s


def is_aggregator_url(url: str | None) -> bool:
    """True when URL points to a job aggregator/board wrapper rather than a company career site."""
    if not url:
        return False
    try:
        host = (urlparse(url).hostname or '').lower()
    except Exception:
        return False
    return any(host == dom or host.endswith('.' + dom) for dom in BOARD_AGGREGATOR_DOMAINS)


def resolve_application_urls(board_url, direct_url=None, easy_apply=False) -> dict:
    """
    Prioritizes direct company career site URLs over portal wrapper links.
    Preserves portal_url for reference while promoting direct_apply_url to primary job_url.
    """
    clean_board = _normalize_http_url(board_url)
    clean_direct = _normalize_http_url(direct_url)

    if clean_direct and not is_aggregator_url(clean_direct):
        return {
            'job_url': clean_direct,
            'direct_apply_url': clean_direct,
            'portal_url': clean_board,
            'is_direct_apply': True,
            'is_easy_apply': False,
        }

    if clean_board and not is_aggregator_url(clean_board):
        return {
            'job_url': clean_board,
            'direct_apply_url': clean_board,
            'portal_url': None,
            'is_direct_apply': True,
            'is_easy_apply': False,
        }

    return {
        'job_url': clean_board or clean_direct,
        'direct_apply_url': None,
        'portal_url': clean_board or clean_direct,
        'is_direct_apply': False,
        'is_easy_apply': bool(easy_apply),
    }


def parse_date(value):
    """Returns None instead of an Invalid Date."""
    if not truthy(value):
        return None
    return parse_js_date(value)


_NON_MONEY = jsre(r'[^0-9.]')


def parse_money(value):
    """"$85,000" | "85000" | 85000 -> 85000. Unreadable -> None."""
    if value is None or value == '':
        return None
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        n = js_number(value)
    else:
        n = js_number(_NON_MONEY.sub('', js_string(value)))
    return js_round(n) if is_finite(n) and n > 0 else None


_PERIODS = [
    (jsre(r'^(year|yearly|annual|annually|per year|yr)$'), 'yearly'),
    (jsre(r'^(hour|hourly|per hour|hr)$'), 'hourly'),
    (jsre(r'^(day|daily|per day)$'), 'daily'),
    (jsre(r'^(week|weekly|per week)$'), 'weekly'),
    (jsre(r'^(month|monthly|per month)$'), 'monthly'),
]


def normalize_salary_period(value):
    """Pay period -> 'yearly' | 'hourly' | 'daily' | 'weekly' | 'monthly'. Unknown -> None."""
    if not truthy(value):
        return None
    v = js_trim(js_string(value).lower())
    for pattern, period in _PERIODS:
        if pattern.search(v):
            return period
    return None


_UNDERSCORE_SPACE = jsre(r'[_\s]+')


def normalize_employment_type(value):
    """"Full-time, Contract" | ["FULL_TIME", "CONTRACT"] -> "full-time, contract" (max 50 chars).
    Only scrapes and standardizes: full-time, part-time, internship, contract.
    Never outputs hybrid, hyrind, or remote as employment_type."""
    if isinstance(value, (list, tuple)):
        parts = [js_string(v) for v in value]
    elif isinstance(value, str):
        parts = value.split(',')
    else:
        parts = []

    cleaned = [_UNDERSCORE_SPACE.sub('-', js_trim(p.lower())) for p in parts]
    normalized = []
    for p in cleaned:
        if not p or any(k in p for k in ('remote', 'telecommute', 'wfh', 'hybrid', 'hyrind')):
            continue
        if 'contract' in p or 'c2c' in p or 'corp' in p or 'temp' in p:
            normalized.append('contract')
        elif 'part' in p:
            normalized.append('part-time')
        elif 'intern' in p:
            normalized.append('internship')
        elif 'full' in p or 'perm' in p or 'direct' in p:
            normalized.append('full-time')

    uniq = unique(normalized)
    return ', '.join(uniq)[:50] if uniq else 'full-time'


def make_content_hash(title: str, company: str, city, state_code) -> str:
    """title|company|city|state hash: the same job on two boards gets the same hash (cross-board dedup)."""
    city_s = '' if city is None else js_string(city)
    state_s = '' if state_code is None else js_string(state_code)
    text = f'{js_trim(title.lower())}|{js_trim(company.lower())}|{city_s}|{state_s}'
    # hash the UTF-8 bytes; a broken surrogate becomes U+FFFD
    text = text.encode('utf-16', 'surrogatepass').decode('utf-16', 'replace')
    return hashlib.sha256(text.encode('utf-8')).hexdigest()


# Words too common in job titles to tell roles apart ("engineer", "senior", ...).
# TITLE_GENERIC_WORDS in .env replaces this list.
DEFAULT_GENERIC_WORDS = (
    'engineer,engineers,engineering,software,developer,development,senior,sr,junior,jr,lead,staff,'
    'principal,associate,i,ii,iii,iv,systems,system,specialist,and,of,the'
)
GENERIC_WORDS = {
    js_trim(w).lower() for w in js_or(conf.env('TITLE_GENERIC_WORDS'), DEFAULT_GENERIC_WORDS).split(',')
    if js_trim(w).lower()
}

# distinctive = only the role's distinctive words must be in the title
#   ("embedded software engineer" keeps "Sr Embedded Engineer")
# all         = every word of the role must be in the title (stricter)
TITLE_MATCH_MODE = 'all' if js_trim(js_or(conf.env('TITLE_MATCH_MODE'), 'distinctive')).lower() == 'all' else 'distinctive'

_ROLE_SPLIT = jsre(r'[^a-z0-9+#]+')
_WS_SPLIT = jsre(r'\s+')
_LEADING_NUM_RE = re.compile(r'^\s*(?:\d+[\.\)]\s*|[-*•]\s*)+')
_PAREN_RE = re.compile(r'\([^)]*\)')

ROLE_MODIFIER_WORDS = {
    'consultant', 'consultants', 'analyst', 'analysts', 'developer', 'developers',
    'engineer', 'engineers', 'specialist', 'specialists', 'coordinator',
    'administrator', 'technician', 'associate', 'support', 'manager', 'architect',
    'functional', 'techno', 'technical', 'production', 'operations', 'implementation',
    'transformation', 'management', 'reporting', 'migration', 'conversion', 'redwood',
    'extracts', 'projects', 'focus', 'with', 'for', 'the', 'and', 'core', 'cloud',
    'systems', 'system', 'solution', 'solutions', 'service', 'services', 'delivery',
}
ENTERPRISE_PLATFORMS = {'oracle', 'workday', 'dynamics', 'salesforce', 'sap', 'peoplesoft', 'servicenow'}


def strip_role_noise(role: str) -> str:
    """Removes numbered prefixes, bullet markers, and parenthetical notes like '(L2/L3)' or '(with ...)'."""
    if not role:
        return ''
    s = _LEADING_NUM_RE.sub('', str(role))
    s = _PAREN_RE.sub(' ', s)
    s = re.sub(r'[–—/]+', ' ', s)
    return re.sub(r'\s+', ' ', s).strip()


def build_actor_search_term(role: str) -> str:
    """
    Produces a clean, high-yield search query for external job boards.
    Compresses overly specific role variants (e.g. '11. Oracle HCM Reporting And Extracts Developer'
    or 'Oracle HCM Techno-Functional Consultant') into shared high-yield queries so sibling
    roles cluster and avoid redundant Apify billing.
    """
    cleaned = strip_role_noise(role)
    if not cleaned:
        return js_trim(role or '')
    words = cleaned.split()
    lower_words = [w.lower() for w in words]

    if lower_words[0] in ENTERPRISE_PLATFORMS or any(p in lower_words for p in ENTERPRISE_PLATFORMS):
        noise_words = {'techno', 'and', 'with', 'focus', 'redwood', 'extracts', 'management'}
        def _is_noise_or_modifier(token: str) -> bool:
            parts = [p for p in token.lower().split('-') if p]
            return bool(parts) and all(p in noise_words or p in ROLE_MODIFIER_WORDS for p in parts)

        core = [w for w in words if not all(p in noise_words for p in w.lower().split('-'))]
        # Drop pure noise/modifier compound words (e.g. 'Techno-Functional Consultant') when >=2 core words remain
        while len(core) > 2 and _is_noise_or_modifier(core[-1]):
            core.pop()
        if len(core) > 3:
            return ' '.join(core[:3])
        return ' '.join(core) if core else cleaned

    if len(words) <= 3:
        return cleaned
    return ' '.join(words[:3])


def distinctive_title_words(role: str) -> list:
    """
    The words that identify a role: "embedded software engineer" -> ["embedded"],
    "iot engineer" -> ["iot"]. Empty when every word is generic ("software engineer").
    """
    cleaned = strip_role_noise(role)
    words = [w for w in _ROLE_SPLIT.split(cleaned.lower()) if w]
    return unique(w for w in words if w not in GENERIC_WORDS)


def _title_contains_word(title: str, word: str) -> bool:
    return bool(jsre('(^|[^a-z0-9])' + re.escape(word), 'i').search(title))


def title_matches_role(title: str, role: str) -> bool:
    """
    Does the job title fit the role?
    Supports standard strict distinctive matching AND smart enterprise-platform matching
    (so 'Oracle Fusion HCM Functional Consultant' matches 'Oracle HCM Techno-Functional Consultant').
    """
    distinctive = distinctive_title_words(role)
    if TITLE_MATCH_MODE == 'all' or len(distinctive) == 0:
        return title_matches_query(title, strip_role_noise(role) or role)

    if all(_title_contains_word(title, w) for w in distinctive):
        return True

    # For multi-word domain/platform roles (e.g. Oracle HCM / Workday / Dynamics 365),
    # allow strong platform + domain token match even when title varies modifiers (Consultant/Analyst/Developer).
    core_tokens = [w for w in distinctive if w not in ROLE_MODIFIER_WORDS]
    platforms_in_role = [w for w in distinctive if w in ENTERPRISE_PLATFORMS]
    if platforms_in_role and all(_title_contains_word(title, p) for p in platforms_in_role):
        non_platform_core = [w for w in core_tokens if w not in ENTERPRISE_PLATFORMS]
        if not non_platform_core:
            return True
        if any(_title_contains_word(title, w) for w in non_platform_core):
            return True
        # Synonyms inside Oracle/Workday domains
        title_low = (title or '').lower()
        if 'hcm' in non_platform_core and ('human capital' in title_low or 'hris' in title_low or 'core hr' in title_low):
            return True
        if 'financial' in non_platform_core or 'financials' in non_platform_core:
            if 'financ' in title_low:
                return True

    return False


def actor_title_keywords(role: str) -> list:
    """
    Keywords for the multi-board actor's requireTitleKeywords. The actor keeps a title containing ANY
    of them, so only the distinctive words are sent. A role without any is sent whole, as a phrase.
    """
    distinctive = distinctive_title_words(role)
    core = [w for w in distinctive if w not in ROLE_MODIFIER_WORDS]
    if core:
        return core
    return distinctive if len(distinctive) > 0 else [js_trim(strip_role_noise(role) or role)]


def title_matches_query(title: str, query: str) -> bool:
    """True if every word of the query appears in the title ("engineer" matches "Engineering")."""
    words = [w for w in _WS_SPLIT.split(query.lower()) if w]
    title_lower = title.lower()
    return all(w in title_lower for w in words)
