"""
Recruiter Scoper Service:
Derives personalized job visibility dynamically from the recruiter's active candidate
assignments and confirmed job roles in the Hyrind database.
Enforces strict backend data isolation, candidate-specific deduplication (excluding jobs
a candidate has already applied for), and tracks per-candidate application status.
"""
from typing import Dict, List, Any, Optional, Set
from django.db.models import Q, QuerySet

from users.models import User
from candidates.models import Candidate, RoleSuggestion, RoleConfirmation, ClientIntake
from recruiters.models import RecruiterAssignment, JobLinkEntry
from ..models import DiscoveredJob, RecruiterJobAssignment
from ..scraper.parser_utils import (
    ENTERPRISE_PLATFORMS,
    actor_title_keywords,
    strip_role_noise,
    title_matches_role,
)
from .experience_detector import (
    build_candidate_experience_exclude_q,
    is_job_compatible_with_candidate,
    parse_candidate_experience_years,
)
from .role_provider import clean_role_display


def _role_has_explicit_seniority_match(role_str: str, job_title: str) -> bool:
    """True when the candidate's confirmed role explicitly names the same seniority tier as the job."""
    r_low = (role_str or '').lower()
    t_low = (job_title or '').lower()
    seniority_tokens = (
        ('principal', 'staff', 'architect', 'director'),
        ('lead', 'manager'),
        ('senior', 'sr'),
    )
    for group in seniority_tokens:
        if any(tok in r_low.split() for tok in group) and any(tok in t_low for tok in group):
            return True
    return False


def _extract_candidate_exp_years(cand: Candidate, intake_data: Optional[Dict[str, Any]] = None) -> Optional[float]:
    raw_val = getattr(cand, 'desired_years_of_experience', None)
    parsed = parse_candidate_experience_years(raw_val)
    if parsed is not None:
        return parsed
    if intake_data and isinstance(intake_data, dict):
        return parse_candidate_experience_years(intake_data.get('desired_exp_years'))
    return None


def _candidate_role_matches_job(
    cand_role: str,
    job_title: str,
    job_target_role: str,
    is_assigned_job: bool = False,
) -> bool:
    """
    Matches a candidate's target role string (handling numbered prefixes, parentheticals,
    multi-role CSVs, and enterprise platform synonyms) against a DiscoveredJob's title
    or target_role.
    """
    if not cand_role:
        return False

    title_low = (job_title or '').lower()
    target_low = (job_target_role or '').lower()
    target_clean = strip_role_noise(target_low).lower()

    sub_parts = [p.strip() for p in str(cand_role).split(',') if p.strip()]
    for raw_part in sub_parts:
        clean_part = strip_role_noise(raw_part)
        if not clean_part:
            continue
        p_low = clean_part.lower()

        if p_low in target_low or p_low in title_low:
            return True

        if target_clean and len(target_clean) >= 4 and (target_clean in p_low):
            return True

        if job_title and title_matches_role(job_title, clean_part):
            return True

        if job_target_role and title_matches_role(job_target_role, clean_part):
            return True

        if is_assigned_job:
            for plat in ENTERPRISE_PLATFORMS:
                if plat in p_low and (plat in title_low or plat in target_low):
                    return True

    return False


def _build_role_q_for_list(role_list: List[str]) -> Q:
    """Builds a SQL Q filter matching any cleaned/variant form of candidate target roles."""
    role_q = Q()
    for full_role in role_list:
        sub_roles = [r.strip() for r in str(full_role).split(',') if r.strip()]
        for sub in sub_roles:
            cleaned = strip_role_noise(sub) or sub
            role_q |= Q(target_role__iexact=sub) | Q(title__icontains=sub)
            if cleaned.lower() != sub.lower():
                role_q |= Q(target_role__iexact=cleaned) | Q(title__icontains=cleaned)

            clean_low = cleaned.lower()
            words = clean_low.split()
            plat_hits = [p for p in ENTERPRISE_PLATFORMS if p in words]
            if plat_hits:
                plat = plat_hits[0]
                role_q |= Q(target_role__iexact=plat)
                core = [w for w in actor_title_keywords(cleaned) if w != plat]
                for cw in core[:3]:
                    if len(cw) >= 2:
                        role_q |= (Q(title__icontains=plat) & Q(title__icontains=cw))
    return role_q


def get_recruiter_assigned_scope(recruiter_user: User, target_candidate_id: Optional[str] = None) -> Dict[str, Any]:
    """
    Retrieves assigned candidates and their confirmed roles for the given recruiter.
    Supports target_candidate_id for direct candidate queries by admin, recruiter, or candidate.
    """
    assignments = RecruiterAssignment.objects.filter(
        recruiter=recruiter_user,
        is_active=True
    ).select_related('candidate', 'candidate__user', 'candidate__user__profile')

    candidates_map = {}
    candidate_ids = []
    cand_objects = {}

    for a in assignments:
        cand = a.candidate
        if not cand or not cand.user:
            continue
        c_id = str(cand.id)
        candidate_ids.append(cand.id)
        cand_objects[c_id] = cand
        cand_name = None
        try:
            if hasattr(cand.user, 'profile') and cand.user.profile and cand.user.profile.full_name:
                cand_name = cand.user.profile.full_name.strip()
        except Exception:
            pass
        if not cand_name:
            cand_name = cand.user.email.split('@')[0].replace('.', ' ').title()

        candidates_map[c_id] = {
            'id': c_id,
            'name': cand_name,
            'email': cand.user.email,
            'status': cand.status,
            'experience_years': None,
            'desired_years_of_experience': getattr(cand, 'desired_years_of_experience', None),
            'roles': [],
        }

    # If target_candidate_id provided, ensure candidate is in map and scope is restricted strictly to target candidate
    if target_candidate_id and target_candidate_id != 'all':
        tc_id = str(target_candidate_id)
        if tc_id in candidates_map:
            candidates_map = {tc_id: candidates_map[tc_id]}
            candidate_ids = [target_candidate_id]
        else:
            try:
                cand = Candidate.objects.select_related('user', 'user__profile').get(id=target_candidate_id)
                if cand.user:
                    candidate_ids = [cand.id]
                    cand_objects[tc_id] = cand
                    cand_name = None
                    try:
                        if hasattr(cand.user, 'profile') and cand.user.profile and cand.user.profile.full_name:
                            cand_name = cand.user.profile.full_name.strip()
                    except Exception:
                        pass
                    if not cand_name:
                        cand_name = cand.user.email.split('@')[0].replace('.', ' ').title()
                    candidates_map = {
                        tc_id: {
                            'id': tc_id,
                            'name': cand_name,
                            'email': cand.user.email,
                            'status': cand.status,
                            'experience_years': None,
                            'desired_years_of_experience': getattr(cand, 'desired_years_of_experience', None),
                            'roles': [],
                        }
                    }
            except Exception:
                pass

    # If logged-in user is a candidate, include self
    if not candidate_ids and getattr(recruiter_user, 'role', None) == 'candidate':
        try:
            cand = Candidate.objects.select_related('user').get(user=recruiter_user)
            c_id = str(cand.id)
            candidate_ids.append(cand.id)
            cand_objects[c_id] = cand
            candidates_map[c_id] = {
                'id': c_id,
                'name': recruiter_user.email.split('@')[0].replace('.', ' ').title(),
                'email': recruiter_user.email,
                'status': cand.status,
                'experience_years': None,
                'desired_years_of_experience': getattr(cand, 'desired_years_of_experience', None),
                'roles': [],
            }
        except Exception:
            pass

    assigned_job_ids = set(
        str(jid)
        for jid in RecruiterJobAssignment.objects.filter(recruiter=recruiter_user).values_list('job_id', flat=True)
    )

    if not candidate_ids:
        return {
            'has_candidates': False,
            'candidates': [],
            'roles': [],
            'candidate_roles_map': {},
            'assigned_job_ids': assigned_job_ids,
        }

    # Populate candidate experience years (Candidate field -> ClientIntake fallback)
    intake_map = {
        str(i['candidate_id']): i['data']
        for i in ClientIntake.objects.filter(candidate_id__in=candidate_ids).values('candidate_id', 'data')
    }
    for c_id, c_info in candidates_map.items():
        cand_obj = cand_objects.get(c_id)
        if cand_obj is not None:
            exp_num = _extract_candidate_exp_years(cand_obj, intake_map.get(c_id))
            c_info['experience_years'] = exp_num
            if exp_num is not None and not c_info.get('desired_years_of_experience'):
                c_info['desired_years_of_experience'] = int(exp_num) if float(exp_num).is_integer() else exp_num

    # 1. Fetch confirmed roles from RoleSuggestion
    suggestions = RoleSuggestion.objects.filter(
        candidate_id__in=candidate_ids,
        candidate_confirmed=True
    ).values('candidate_id', 'role_title')

    for s in suggestions:
        c_id = str(s['candidate_id'])
        raw_title = (s['role_title'] or '').strip()
        r_title = clean_role_display(raw_title) if raw_title else ''
        if r_title and c_id in candidates_map:
            if r_title not in candidates_map[c_id]['roles']:
                candidates_map[c_id]['roles'].append(r_title)

    # 2. Fetch accepted roles from RoleConfirmation
    confirmations = RoleConfirmation.objects.filter(
        candidate_id__in=candidate_ids,
        response='accepted'
    ).select_related('suggestion').values('candidate_id', 'suggestion__role_title', 'custom_role_title')

    for c in confirmations:
        c_id = str(c['candidate_id'])
        raw_title = (c['custom_role_title'] or c['suggestion__role_title'] or '').strip()
        r_title = clean_role_display(raw_title) if raw_title else ''
        if r_title and c_id in candidates_map:
            if r_title not in candidates_map[c_id]['roles']:
                candidates_map[c_id]['roles'].append(r_title)

    # Collect distinct roles across all assigned candidates
    distinct_roles = set()
    for c_info in candidates_map.values():
        for r in c_info['roles']:
            distinct_roles.add(r)

    return {
        'has_candidates': True,
        'candidates': list(candidates_map.values()),
        'roles': sorted(list(distinct_roles)),
        'candidate_roles_map': candidates_map,
        'assigned_job_ids': assigned_job_ids,
    }


def is_job_in_recruiter_scope(recruiter_user: User, job: DiscoveredJob, scope: Optional[Dict[str, Any]] = None) -> bool:
    """
    Authorizes access to a single DiscoveredJob detail for a recruiter/admin:
    - Admins always allowed.
    - Explicitly assigned RecruiterJobAssignment always allowed.
    - Jobs matching any assigned candidate's cleaned/normalized role allowed.
    """
    if getattr(recruiter_user, 'role', None) == 'admin':
        return True
    if RecruiterJobAssignment.objects.filter(job=job, recruiter=recruiter_user).exists():
        return True
    if scope is None:
        scope = get_recruiter_assigned_scope(recruiter_user)
    job_title = job.title or ''
    job_target = job.target_role or ''
    for cand in scope.get('candidates', []):
        for r in cand.get('roles', []):
            if _candidate_role_matches_job(r, job_title, job_target, is_assigned_job=False):
                return True
    return False


def build_recruiter_jobs_queryset(
    recruiter_user: User,
    candidate_id: Optional[str] = None,
    role_filter: Optional[str] = None,
    base_qs: Optional[QuerySet] = None,
    disc_filter: Optional[str] = None,
    app_status: Optional[str] = None,
    respect_experience: bool = True,
) -> QuerySet:
    """
    Returns a QuerySet of DiscoveredJob restricted strictly to the candidate roles
    assigned to the authenticated recruiter, combined with any explicitly distributed jobs.
    Enforces per-candidate experience seniority limits when `respect_experience=True`.
    If a specific candidate_id is selected, excludes jobs that candidate has ALREADY applied for.
    Excludes duplicate scraped jobs by default.
    """
    if base_qs is None:
        base_qs = DiscoveredJob.objects.filter(is_duplicate=False).exclude(review_status='ALREADY_EXISTS')
    else:
        base_qs = base_qs.filter(is_duplicate=False).exclude(review_status='ALREADY_EXISTS')

    scope = get_recruiter_assigned_scope(recruiter_user, target_candidate_id=candidate_id)

    # Fetch any jobs explicitly assigned to this recruiter by admin
    assigned_job_ids = list(
        RecruiterJobAssignment.objects.filter(recruiter=recruiter_user).values_list('job_id', flat=True)
    )

    if not scope['has_candidates'] and not assigned_job_ids:
        return base_qs.none()

    # Build OR query across matching candidate roles + experience limits + assigned jobs
    final_q = Q()
    if candidate_id and candidate_id != 'all':
        cand_info = scope['candidate_roles_map'].get(str(candidate_id))
        if not cand_info:
            return base_qs.none()
        cand_roles = cand_info['roles']
        if role_filter and role_filter != 'all':
            requested = [r.strip() for r in role_filter.split(',') if r.strip()]
            matched = [r for r in requested if r in cand_roles or clean_role_display(r) in cand_roles]
            target_roles = matched if matched else requested
        else:
            target_roles = cand_roles

        if target_roles:
            cand_q = _build_role_q_for_list(target_roles)
            if respect_experience:
                excl_q = build_candidate_experience_exclude_q(cand_info.get('experience_years'), confirmed_roles=cand_roles)
                if excl_q is not None:
                    cand_q = cand_q & ~excl_q
            final_q |= cand_q
    elif role_filter and role_filter != 'all':
        requested = [r.strip() for r in role_filter.split(',') if r.strip()]
        role_q = _build_role_q_for_list(requested)
        if respect_experience:
            matching_cands = [
                c for c in scope['candidates']
                if any(req in c['roles'] or clean_role_display(req) in c['roles'] for req in requested)
            ]
            if matching_cands and all(c.get('experience_years') is not None for c in matching_cands):
                max_exp = max(c['experience_years'] for c in matching_cands)
                all_c_roles = [r for c in matching_cands for r in c.get('roles', [])]
                excl_q = build_candidate_experience_exclude_q(max_exp, confirmed_roles=all_c_roles)
                if excl_q is not None:
                    role_q = role_q & ~excl_q
        final_q |= role_q
    else:
        for cand_info in scope['candidates']:
            cand_roles = cand_info.get('roles') or []
            if not cand_roles:
                continue
            cand_q = _build_role_q_for_list(cand_roles)
            if respect_experience:
                excl_q = build_candidate_experience_exclude_q(cand_info.get('experience_years'), confirmed_roles=cand_roles)
                if excl_q is not None:
                    cand_q = cand_q & ~excl_q
            final_q |= cand_q

    if assigned_job_ids and (not candidate_id or candidate_id == 'all'):
        final_q |= Q(id__in=assigned_job_ids)

    if not final_q:
        return base_qs.none()

    qs = base_qs.filter(final_q).distinct()

    # CANDIDATE-SPECIFIC SCOPING & STATUS HANDLING:
    if candidate_id and candidate_id != 'all':
        from ..models import CandidateJobOpportunity

        status_mode = (app_status or '').strip().upper()
        if not status_mode:
            if disc_filter in ('DISMISSED', 'REJECTED'):
                status_mode = 'REJECTED'
            else:
                status_mode = 'NOT_APPLIED'

        if status_mode == 'ALL':
            return qs

        elif status_mode == 'APPLIED':
            opp_job_ids = list(
                CandidateJobOpportunity.objects.filter(
                    candidate_id=candidate_id,
                    status='APPLIED'
                ).values_list('job_id', flat=True)
            )
            applied_entries = list(
                JobLinkEntry.objects.filter(
                    candidate_id=candidate_id
                ).exclude(application_status__iexact='rejected').values('company_name', 'role_title', 'job_url')
            )
            app_urls = [e['job_url'].strip() for e in applied_entries if e.get('job_url') and len(e['job_url'].strip()) > 10]
            app_q = Q(id__in=opp_job_ids)
            if app_urls:
                app_q |= Q(job_url__in=app_urls) | Q(portal_url__in=app_urls) | Q(direct_apply_url__in=app_urls) | Q(portal_url__in=app_urls) | Q(direct_apply_url__in=app_urls)
            for entry in applied_entries:
                comp = (entry.get('company_name') or '').strip()
                role = (entry.get('role_title') or '').strip()
                if comp and role:
                    app_q |= (
                        (Q(company_name__iexact=comp) | Q(company_name_norm__iexact=comp.lower())) &
                        (Q(title__icontains=role) | Q(target_role__iexact=role))
                    )
            return qs.filter(app_q).distinct()

        elif status_mode in ('DISMISSED', 'REJECTED'):
            # Only include jobs that are dismissed or rejected for this candidate!
            opp_job_ids = list(
                CandidateJobOpportunity.objects.filter(
                    candidate_id=candidate_id
                ).filter(
                    Q(discovery_status__in=['DISMISSED', 'REJECTED']) | Q(status='REJECTED')
                ).values_list('job_id', flat=True)
            )

            # Match DiscoveredJobs from rejected JobLinkEntry records
            rejected_entries = list(
                JobLinkEntry.objects.filter(
                    candidate_id=candidate_id,
                    application_status__iexact='rejected'
                ).values('company_name', 'role_title', 'job_url')
            )
            rej_urls = [e['job_url'].strip() for e in rejected_entries if e.get('job_url') and len(e['job_url'].strip()) > 10]
            
            rej_q = Q(id__in=opp_job_ids)
            if rej_urls:
                rej_q |= Q(job_url__in=rej_urls) | Q(portal_url__in=rej_urls) | Q(direct_apply_url__in=rej_urls) | Q(portal_url__in=rej_urls) | Q(direct_apply_url__in=rej_urls)
            for entry in rejected_entries:
                comp = (entry.get('company_name') or '').strip()
                role = (entry.get('role_title') or '').strip()
                if comp and role:
                    rej_q |= (
                        (Q(company_name__iexact=comp) | Q(company_name_norm__iexact=comp.lower())) &
                        (Q(title__icontains=role) | Q(target_role__iexact=role))
                    )
            return qs.filter(rej_q).distinct()

        else:
            # Active / NOT_APPLIED view: exclude jobs that this candidate already applied for or rejected
            applied_entries = JobLinkEntry.objects.filter(
                candidate_id=candidate_id
            ).values('company_name', 'role_title', 'job_url')

            applied_urls = [e['job_url'].strip() for e in applied_entries if e.get('job_url') and len(e['job_url'].strip()) > 10]
            if applied_urls:
                qs = qs.exclude(
                    Q(job_url__in=applied_urls) | Q(portal_url__in=applied_urls) | Q(direct_apply_url__in=applied_urls)
                )

            for entry in applied_entries:
                comp = (entry.get('company_name') or '').strip()
                role = (entry.get('role_title') or '').strip()
                if comp and role:
                    qs = qs.exclude(
                        (Q(company_name__iexact=comp) | Q(company_name_norm__iexact=comp.lower())) &
                        (Q(title__icontains=role) | Q(target_role__iexact=role))
                    )

            # Also exclude jobs marked dismissed, rejected or applied in CandidateJobOpportunity
            opp_excluded_ids = list(
                CandidateJobOpportunity.objects.filter(
                    candidate_id=candidate_id
                ).filter(
                    Q(discovery_status__in=['DISMISSED', 'REJECTED']) | Q(status__in=['APPLIED', 'REJECTED'])
                ).values_list('job_id', flat=True)
            )
            if opp_excluded_ids:
                qs = qs.exclude(id__in=opp_excluded_ids)

    return qs


def _is_serialized_job_exp_compatible(
    job_dict: Dict[str, Any],
    candidate_years: Optional[float],
    confirmed_roles: Optional[List[str]] = None,
) -> bool:
    if candidate_years is None:
        return True

    class _JobStub:
        def __init__(self, d: Dict[str, Any]):
            self.title = d.get('title') or ''
            self.experience_min_years = d.get('experience_min_years')
            self.experience_level = d.get('experience_level') or ''

    return is_job_compatible_with_candidate(_JobStub(job_dict), candidate_years, confirmed_roles=confirmed_roles)


def attach_matching_candidate_context(
    jobs_data: List[Dict[str, Any]],
    scope: Dict[str, Any],
    respect_experience: bool = True,
) -> List[Dict[str, Any]]:
    """
    Attaches which assigned candidate(s) and role match each job in the list,
    along with their current application status (whether candidate already applied).
    """
    candidates = scope.get('candidates', [])
    assigned_job_ids: Set[str] = set(str(j) for j in (scope.get('assigned_job_ids') or ()))
    if not candidates:
        for job in jobs_data:
            job_id_str = str(job.get('id', ''))
            job['matching_candidates'] = []
            job['matching_roles'] = []
            job['has_applied_any'] = False
            job['all_applied'] = False
            job['is_explicitly_assigned'] = job_id_str in assigned_job_ids
        return jobs_data

    candidate_ids = [c['id'] for c in candidates]

    # Pre-fetch candidate applications in bulk to avoid N+1 queries
    existing_applications = list(
        JobLinkEntry.objects.filter(candidate_id__in=candidate_ids)
        .values('candidate_id', 'company_name', 'role_title', 'job_url', 'application_status', 'created_at')
    )

    from ..models import CandidateJobOpportunity
    job_ids = [j['id'] for j in jobs_data if 'id' in j]
    opps = list(
        CandidateJobOpportunity.objects.filter(
            candidate_id__in=candidate_ids,
            job_id__in=job_ids
        ).values(
            'candidate_id', 'job_id', 'status', 'discovery_status',
            'rejection_reason', 'dismissal_reason', 'dismissal_comments', 'dismissed_at', 'dismissed_by__email', 'applied_at'
        )
    )
    opp_map = {
        (str(o['candidate_id']), str(o['job_id'])): o for o in opps
    }

    for job in jobs_data:
        raw_target_role = job.get('target_role') or ''
        raw_title = job.get('title') or ''
        target_role = raw_target_role.lower()
        title = raw_title.lower()
        company = (job.get('company_name') or '').lower()
        job_url = (job.get('job_url') or '').strip()
        job_id_str = str(job.get('id', ''))
        is_assigned = job_id_str in assigned_job_ids

        matching_cands = []
        matching_roles = set()
        fallback_assigned_cands = []

        for c in candidates:
            c_matches = False
            exp_ok = True
            for r in c.get('roles', []):
                if _candidate_role_matches_job(r, raw_title, raw_target_role, is_assigned_job=is_assigned):
                    exp_ok = (
                        (not respect_experience)
                        or _is_serialized_job_exp_compatible(job, c.get('experience_years'), confirmed_roles=c.get('roles'))
                    )
                    if not exp_ok:
                        if is_assigned:
                            fallback_assigned_cands.append((c, r, True))
                        continue
                    c_matches = True
                    matching_roles.add(r)
                    break

            if c_matches:
                fallback_assigned_cands.append((c, None, False))

        # For explicitly assigned jobs where strict experience filtered out every candidate,
        # keep the role/platform-matched candidate with an experience_mismatch flag instead of showing "Unassigned".
        effective_matches = [(c, exp_m) for (c, _r, exp_m) in fallback_assigned_cands if not exp_m]
        if not effective_matches and is_assigned and fallback_assigned_cands:
            for c, r, exp_m in fallback_assigned_cands:
                if r:
                    matching_roles.add(r)
                effective_matches.append((c, exp_m))

        for c, exp_mismatch in effective_matches:
            if True:
                c_id_str = str(c['id'])
                # Check CandidateJobOpportunity first
                opp = opp_map.get((c_id_str, job_id_str))
                c_status = 'NOT_APPLIED'
                c_disc_status = 'ACTIVE'
                rejection_reason = None
                dismissal_reason = None
                dismissal_comments = None
                dismissed_date = None
                dismissed_by = None
                applied_date = None

                if opp:
                    c_status = opp['status']
                    c_disc_status = opp.get('discovery_status') or 'ACTIVE'
                    if c_status == 'REJECTED' or c_disc_status in ('DISMISSED', 'REJECTED'):
                        c_status = 'REJECTED'
                        c_disc_status = 'DISMISSED'
                    rejection_reason = opp.get('rejection_reason') or opp.get('dismissal_reason')
                    dismissal_reason = opp.get('dismissal_reason') or opp.get('rejection_reason')
                    dismissal_comments = opp.get('dismissal_comments')
                    dismissed_date = opp['dismissed_at'].isoformat() if opp.get('dismissed_at') else None
                    dismissed_by = opp.get('dismissed_by__email')
                    applied_date = opp['applied_at'].date().isoformat() if opp.get('applied_at') else None
                else:
                    def _norm_url(u):
                        if not u:
                            return ''
                        u = u.strip().lower()
                        for p in ('https://', 'http://'):
                            if u.startswith(p):
                                u = u[len(p):]
                                break
                        if u.startswith('www.'):
                            u = u[4:]
                        return u.rstrip('/')

                    job_urls_norm = {
                        _norm_url(u)
                        for u in (job_url, job.get('portal_url'), job.get('direct_apply_url'))
                        if u
                    }
                    job_urls_norm.discard('')

                    # Fallback check from existing JobLinkEntry records
                    for app in existing_applications:
                        if str(app['candidate_id']) == c_id_str:
                            app_url = (app.get('job_url') or '').strip()
                            app_comp = (app.get('company_name') or '').lower().strip()
                            app_role = (app.get('role_title') or '').lower().strip()
                            app_status = (app.get('application_status') or '').lower()

                            # Match by normalized URL (primary, portal, or direct URL) or (company + role overlap)
                            url_match = bool(app_url and job_urls_norm and _norm_url(app_url) in job_urls_norm)
                            comp_match = bool(app_comp and (app_comp in company or company in app_comp) and (app_role in title or app_role in target_role or title in app_role or target_role in app_role))

                            if url_match or comp_match:
                                if app_status == 'rejected':
                                    c_status = 'REJECTED'
                                    c_disc_status = 'DISMISSED'
                                    rejection_reason = app.get('notes') or 'Rejected Application'
                                    dismissal_reason = rejection_reason
                                else:
                                    c_status = 'APPLIED'
                                applied_date = app['created_at'].date().isoformat() if app.get('created_at') else None
                                break

                has_applied = (c_status == 'APPLIED')

                matching_cands.append({
                    'id': c['id'],
                    'name': c['name'],
                    'email': c['email'],
                    'status': c_status,
                    'discovery_status': c_disc_status,
                    'is_dismissed': (c_disc_status == 'DISMISSED' or c_status == 'REJECTED'),
                    'dismissal_reason': dismissal_reason or rejection_reason,
                    'dismissal_comments': dismissal_comments,
                    'dismissed_date': dismissed_date,
                    'dismissed_by': dismissed_by,
                    'has_applied': has_applied,
                    'application_status': c_status.lower(),
                    'rejection_reason': rejection_reason or dismissal_reason,
                    'applied_date': applied_date,
                    'experience_years': c.get('experience_years'),
                    'experience_mismatch': exp_mismatch,
                })

        job['matching_candidates'] = matching_cands
        job['matching_roles'] = sorted(list(matching_roles))
        job['has_applied_any'] = any(c['has_applied'] for c in matching_cands)
        job['all_applied'] = len(matching_cands) > 0 and all(c['has_applied'] for c in matching_cands)
        job['is_explicitly_assigned'] = is_assigned

    return jobs_data
