import logging
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response
from django.utils import timezone
from django.core.exceptions import ValidationError
from django.core.validators import URLValidator
from django.db.models import Q
from datetime import datetime

from django.conf import settings
from users.permissions import IsAdmin, IsApproved, IsRecruiter, IsCandidate
from users.models import User
from audit.utils import log_action
from notifications.utils import send_email, get_styled_email_html, create_notification
from .models import (
    Candidate, ClientIntake, RoleSuggestion, RoleConfirmation, CredentialVersion,
    Referral, InterviewLog, PlacementClosure, CandidateLegacyPayment, InterestedCandidate, GeneralEnquiry,
    WorkExperience, Certification,
)
from billing.models import Payment
from .serializers import (
    CandidateSerializer, CandidateListSerializer, ClientIntakeSerializer,
    RoleSuggestionSerializer, CredentialVersionSerializer,
    ReferralSerializer, InterviewLogSerializer, PlacementClosureSerializer,
    PaymentSerializer, InterestedCandidateSerializer, RoleConfirmationSerializer,
    GeneralEnquirySerializer,
)
from billing.utils import ensure_default_subscription

logger = logging.getLogger(__name__)


# ─── Candidate CRUD ───

@api_view(['GET'])
@permission_classes([IsApproved])
def candidate_me(request):
    """Return the Candidate record for the logged-in user, creating it lazily if needed."""
    if request.user.role != 'candidate':
        return Response({'error': 'Not a candidate user'}, status=status.HTTP_403_FORBIDDEN)
    candidate, created = Candidate.objects.get_or_create(
        user=request.user,
        defaults={'status': 'approved'},
    )
    if not created and candidate.status == 'pending_approval':
        candidate.status = 'approved'
        candidate.save(update_fields=['status'])
    return Response(CandidateSerializer(candidate).data)


@api_view(['GET'])
@permission_classes([IsApproved])
def candidate_list(request):
    from django.db.models import Subquery, OuterRef, IntegerField, Count
    from django.db.models.functions import Coalesce
    from recruiters.models import JobLinkEntry
    from .models import InterviewLog

    app_sub = JobLinkEntry.objects.filter(candidate=OuterRef('id')).values('candidate').annotate(cnt=Count('id')).values('cnt')
    int_sub = InterviewLog.objects.filter(candidate=OuterRef('id')).values('candidate').annotate(cnt=Count('id')).values('cnt')

    base_qs = Candidate.objects.select_related('user__profile', 'subscription').annotate(
        annotated_total_applications=Coalesce(Subquery(app_sub, output_field=IntegerField()), 0),
        annotated_total_interviews=Coalesce(Subquery(int_sub, output_field=IntegerField()), 0)
    )

    if request.user.role in ('admin', 'team_lead', 'team_manager'):
        qs = base_qs.all()
    elif request.user.role in ('recruiter',):
        assigned_ids = request.user.recruiter_assignments.filter(
            is_active=True
        ).values_list('candidate_id', flat=True)
        qs = base_qs.filter(id__in=assigned_ids)
    else:
        qs = base_qs.filter(user=request.user)

    status_filter = request.query_params.get('status')
    if status_filter:
        qs = qs.filter(status=status_filter)

    search = request.query_params.get('search', '').strip()
    if search:
        qs = qs.filter(
            Q(user__email__icontains=search) |
            Q(user__profile__full_name__icontains=search)
        )

    ordering = request.query_params.get('ordering', '-created_at')
    ordering_map = {
        'id': 'user__seq_number',
        '-id': '-user__seq_number',
        'display_id': 'user__seq_number',
        '-display_id': '-user__seq_number',
        'seq_number': 'user__seq_number',
        '-seq_number': '-user__seq_number',
        'created_at': 'created_at',
        '-created_at': '-created_at',
        'status': 'status',
        '-status': '-status',
    }
    db_order = ordering_map.get(ordering, '-created_at')
    qs = qs.order_by(db_order)
    total = qs.count()
    page = int(request.query_params.get('page', 0))
    page_size = int(request.query_params.get('page_size', 0))
    if page > 0 and page_size > 0:
        start = (page - 1) * page_size
        data = CandidateListSerializer(qs[start:start + page_size], many=True).data
        return Response({'total': total, 'results': data})

    return Response(CandidateListSerializer(qs, many=True).data)


POST_CONFIRM_ROLE_STATUSES = {
    'roles_confirmed', 'payment_pending', 'pending_payment', 'payment_completed',
    'credentials_submitted', 'active_marketing', 'paused', 'on_hold', 'past_due',
}


def _strip_role_prefix(title: str) -> str:
    try:
        from job_discovery.services.role_provider import clean_role_display
        cleaned = clean_role_display(str(title or ''))
        if cleaned:
            return cleaned
    except Exception:
        pass
    import re
    return re.sub(r'^\s*(?:\d+[\.\)]\s*|[-*•]\s*)+', '', str(title or '')).strip()


def _has_recruiter_candidate_access(user, candidate_id) -> bool:
    """Admins, Team Leads, and Team Managers can manage all; Recruiters only assigned candidates."""
    if getattr(user, 'role', None) in ('admin', 'team_lead', 'team_manager'):
        return True
    if getattr(user, 'role', None) == 'recruiter':
        from recruiters.models import RecruiterAssignment
        return RecruiterAssignment.objects.filter(
            recruiter=user,
            candidate_id=candidate_id,
            is_active=True,
        ).exists()
    return False


@api_view(['GET', 'PATCH'])
@permission_classes([IsApproved])
def candidate_detail(request, candidate_id):
    try:
        try:
            candidate = Candidate.objects.select_related('user__profile').get(id=candidate_id)
        except (Candidate.DoesNotExist, ValueError, ValidationError):
            # Fallback for when a User ID is passed instead of Candidate ID
            candidate = Candidate.objects.select_related('user__profile').get(user_id=candidate_id)
    except Candidate.DoesNotExist:
        return Response({'error': 'Not found'}, status=status.HTTP_404_NOT_FOUND)

    if request.method == 'PATCH':
        if not _has_recruiter_candidate_access(request.user, candidate.id):
            return Response({'error': 'You do not have permission to update this candidate.'}, status=status.HTTP_403_FORBIDDEN)
        update_fields = []
        audit_changes = {}
        if 'desired_years_of_experience' in request.data:
            raw_exp = request.data.get('desired_years_of_experience')
            if raw_exp is None or raw_exp == '':
                candidate.desired_years_of_experience = None
                update_fields.append('desired_years_of_experience')
                audit_changes['desired_years_of_experience'] = None
            else:
                from job_discovery.services.experience_detector import parse_candidate_experience_years
                parsed_exp = parse_candidate_experience_years(raw_exp)
                if parsed_exp is None:
                    return Response(
                        {'error': 'Invalid desired_years_of_experience. Provide a number between 0 and 40.'},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                candidate.desired_years_of_experience = int(round(parsed_exp))
                update_fields.append('desired_years_of_experience')
                audit_changes['desired_years_of_experience'] = candidate.desired_years_of_experience
        if 'target_role' in request.data:
            candidate.target_role = str(request.data.get('target_role') or '').strip()
            update_fields.append('target_role')
            audit_changes['target_role'] = candidate.target_role
        if update_fields:
            candidate.save(update_fields=update_fields)
            log_action(request.user, 'candidate_updated', str(candidate.id), 'candidate', audit_changes)

    return Response(CandidateSerializer(candidate).data)


@api_view(['GET'])
@permission_classes([IsRecruiter])
def interested_candidate_list(request):
    qs = InterestedCandidate.objects.all().order_by('-created_at')
    search = request.query_params.get('search', '').strip()
    if search:
        qs = qs.filter(
            Q(name__icontains=search) |
            Q(email__icontains=search) |
            Q(university__icontains=search) |
            Q(referral_source__icontains=search)
        )
    return Response(InterestedCandidateSerializer(qs, many=True).data)


@api_view(['GET', 'PATCH'])
@permission_classes([IsRecruiter])
def interested_candidate_detail(request, lead_id):
    try:
        lead = InterestedCandidate.objects.get(id=lead_id)
    except InterestedCandidate.DoesNotExist:
        return Response({'error': 'Not found'}, status=status.HTTP_404_NOT_FOUND)

    if request.method == 'PATCH':
        serializer = InterestedCandidateSerializer(lead, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data)

    return Response(InterestedCandidateSerializer(lead).data)


@api_view(['POST'])
@permission_classes([IsAdmin])
def update_candidate_status(request, candidate_id):
    try:
        candidate = Candidate.objects.get(id=candidate_id)
    except Candidate.DoesNotExist:
        return Response({'error': 'Not found'}, status=status.HTTP_404_NOT_FOUND)

    new_status = request.data.get('status')
    old_status = candidate.status
    candidate.status = new_status
    candidate.save()

    log_action(request.user, 'status_change', str(candidate.id), 'candidate',
               {'old': old_status, 'new': new_status})

    # ── Email: Roles Published to Candidate ──
    if new_status == 'roles_published' and old_status != 'roles_published':
        cand_name = candidate.user.profile.full_name if hasattr(candidate.user, 'profile') else candidate.user.email
        try:
            send_email(
                to=candidate.user.email,
                subject='Roles Published for Your Review – Hyrind',
                html=get_styled_email_html(
                    cand_name,
                    '<p>Great news! Your team has reviewed your profile and published suggested roles for your marketing.</p>'
                    '<p>Please log in to review the suggested roles and confirm your selections.</p>',
                    action_label="Review Roles",
                    action_url="/candidate-dashboard"
                ),
            )
            create_notification(
                candidate.user,
                'Roles Published',
                'Your suggested roles are ready for review. Please confirm your selections.',
                link='/candidate-dashboard'
            )
        except Exception:
            pass

    return Response({'message': f'Status updated to {new_status}'})


# ─── Intake ───

def validate_intake_data(data):
    """Validate intake form data — aligned with CandidateIntakePage.tsx field names."""
    errors = {}

    # Required personal fields (frontend sends camelCase-mapped to snake_case)
    required_personal = [
        'first_name', 'last_name', 'dob', 'phone_number', 'email',
        'current_address', 'visa_status', 'first_entry_us', 'total_years_us',
    ]
    for field in required_personal:
        if not data.get(field):
            errors[field] = f"{field.replace('_', ' ').title()} is required"

    # Required skills fields
    required_skills = ['skilled_in', 'recently_learned', 'experienced_with', 'learning_now']
    for field in required_skills:
        if not data.get(field):
            errors[field] = f"{field.replace('_', ' ').title()} is required"

    # Required education fields
    required_education = [
        'highest_degree', 'masters_field', 'masters_uni', 'masters_grad_date',
        'bachelors_degree', 'bachelors_field', 'bachelors_uni', 'bachelors_grad_date',
    ]
    for field in required_education:
        if not data.get(field):
            errors[field] = f"{field.replace('_', ' ').title()} is required"

    # Required preferences
    required_prefs = ['desired_role', 'desired_exp_years']
    for field in required_prefs:
        if not data.get(field):
            errors[field] = f"{field.replace('_', ' ').title()} is required"

    # File URL validation (files must have been pre-uploaded)
    document_url_fields = ['resume_url', 'passport_url', 'gov_id_url', 'visa_url', 'work_auth_url']
    for url_field in document_url_fields:
        if data.get(url_field):
            try:
                URLValidator()(data[url_field])
            except ValidationError:
                errors[url_field] = f"Invalid URL format for {url_field}"

    # Date format validation (ISO 8601: YYYY-MM-DD is preferred)
    # Graduation date fields accept flexible human-readable formats
    # (e.g. "May 2024", "12/2021", "2021", "December 2021", "05-2024")
    grad_date_fields = {'masters_grad_date', 'bachelors_grad_date'}
    date_fields = ['dob', 'first_entry_us', 'masters_grad_date', 'bachelors_grad_date']
    for date_field in date_fields:
        if data.get(date_field):
            raw = str(data[date_field]).strip()
            parsed_date = None

            # 1. Try standard full-date formats
            for fmt in ('%Y-%m-%d', '%m/%d/%Y', '%m-%d-%Y'):
                try:
                    parsed_date = datetime.strptime(raw, fmt)
                    break
                except (ValueError, TypeError):
                    continue

            # 2. For graduation fields, try additional flexible formats
            if parsed_date is None and date_field in grad_date_fields:
                # Month+Year combos: "May 2024", "December 2021", "05/2024", "05-2024", "May-2024"
                month_year_formats = [
                    '%B %Y',    # "May 2024", "December 2021"
                    '%b %Y',    # "May 2024" (abbreviated)
                    '%m/%Y',    # "05/2024"
                    '%m-%Y',    # "05-2024"
                    '%B-%Y',    # "May-2024"
                    '%b-%Y',    # "May-2024" (abbreviated)
                    '%Y/%m',    # "2024/05"
                ]
                for fmt in month_year_formats:
                    try:
                        parsed_date = datetime.strptime(raw, fmt)
                        break
                    except (ValueError, TypeError):
                        continue

                # Year-only: "2021"
                if parsed_date is None and raw.isdigit() and 1900 <= int(raw) <= 2100:
                    parsed_date = datetime(int(raw), 1, 1)

                # Last resort: try general date parsing
                if parsed_date is None:
                    try:
                        from dateutil import parser as dateutil_parser
                        parsed_date = dateutil_parser.parse(raw, dayfirst=False)
                    except Exception:
                        pass

            if parsed_date:
                # Normalize to YYYY-MM-DD so downstream date parsing works
                data[date_field] = parsed_date.strftime('%Y-%m-%d')
            else:
                if date_field in grad_date_fields:
                    errors[date_field] = f"{date_field} must be a valid date (e.g. May 2024, 2021, or MM-DD-YYYY)"
                else:
                    errors[date_field] = f"{date_field} must be a valid date (YYYY-MM-DD)"

    # Phone validation
    if data.get('phone_number'):
        phone = str(data['phone_number']).replace('-', '').replace(' ', '').replace('+', '')
        if not phone.isdigit() or len(phone) < 6:
            errors['phone_number'] = "Invalid phone number format"

    # Certifications validation if enabled
    if data.get('has_certs') == 'yes':
        certs = data.get('certifications')
        if not certs or not isinstance(certs, list):
            errors['certifications'] = "Please add at least one certification entry"
        else:
            cert_errors = []
            for index, cert in enumerate(certs):
                single_errors = {}
                if not cert.get('name'):
                    single_errors['name'] = "Certification name is required"
                if not cert.get('organization'):
                    single_errors['organization'] = "Issuing organization is required"
                
                # Validate issued_date
                issued_date = cert.get('issued_date')
                if not issued_date:
                    single_errors['issued_date'] = "Issued date is required"
                else:
                    raw = str(issued_date).strip()
                    parsed_issued = None
                    for fmt in ('%Y-%m-%d', '%m/%d/%Y', '%m-%d-%Y'):
                        try:
                            parsed_issued = datetime.strptime(raw, fmt)
                            break
                        except (ValueError, TypeError):
                            continue
                    if parsed_issued:
                        cert['issued_date'] = parsed_issued.strftime('%Y-%m-%d')
                    else:
                        single_errors['issued_date'] = "Must be a valid date"

                # Validate expires_date (if present)
                expires_date = cert.get('expires_date')
                if expires_date:
                    raw = str(expires_date).strip()
                    parsed_expires = None
                    for fmt in ('%Y-%m-%d', '%m/%d/%Y', '%m-%d-%Y'):
                        try:
                            parsed_expires = datetime.strptime(raw, fmt)
                            break
                        except (ValueError, TypeError):
                            continue
                    if parsed_expires:
                        cert['expires_date'] = parsed_expires.strftime('%Y-%m-%d')
                    else:
                        single_errors['expires_date'] = "Must be a valid date"

                # Validate credential_url (if present)
                cred_url = cert.get('credential_url')
                if cred_url:
                    try:
                        URLValidator()(cred_url)
                    except ValidationError:
                        single_errors['credential_url'] = "Invalid URL format"

                if single_errors:
                    cert_errors.append({'index': index, 'errors': single_errors})
            
            if cert_errors:
                errors['certifications'] = cert_errors

    return errors


@api_view(['GET', 'POST'])
@permission_classes([IsApproved])
def intake(request, candidate_id):
    try:
        candidate = Candidate.objects.select_related('user__profile').get(id=candidate_id)
    except Candidate.DoesNotExist:
        return Response({'error': 'Not found'}, status=status.HTTP_404_NOT_FOUND)

    if request.method == 'GET':
        try:
            intake = ClientIntake.objects.get(candidate=candidate)
            return Response(ClientIntakeSerializer(intake).data)
        except ClientIntake.DoesNotExist:
            # Fallback: Pre-populate from Candidate + User Profile for initial form load
            initial_data = {
                'full_name': candidate.user.profile.full_name,
                'phone': candidate.user.profile.phone,
                'email': candidate.user.email,
                'university': candidate.university,
                'major': candidate.major,
                'degree': candidate.degree,
                'graduation_year': candidate.graduation_year or (str(candidate.graduation_date.year) if candidate.graduation_date else ""),
                'graduation_date': candidate.graduation_date.strftime('%Y-%m-%d') if candidate.graduation_date else "",
                'visa_status': candidate.visa_status,
                'linkedin_url': candidate.linkedin_url,
                'portfolio_url': candidate.portfolio_url,
                'current_location': candidate.current_location,
                'notes': candidate.notes,
            }
            return Response({'candidate': str(candidate_id), 'data': initial_data, 'is_locked': False})

    # Check lock
    try:
        existing = ClientIntake.objects.get(candidate=candidate)
        if existing.is_locked:
            return Response({'error': 'Intake is locked. Contact admin to reopen.'}, status=status.HTTP_403_FORBIDDEN)
    except ClientIntake.DoesNotExist:
        pass

    # Accept both { data: {...} } (legacy) and flat field submission
    payload = request.data.get('data') if 'data' in request.data else request.data

    # Validate intake data
    validation_errors = validate_intake_data(payload)
    if validation_errors:
        return Response({
            'error': 'Validation failed',
            'validation_errors': validation_errors
        }, status=status.HTTP_400_BAD_REQUEST)

    # Check if this intake was already submitted previously (for resubmission email logic)
    is_reopen_resubmit = ClientIntake.objects.filter(candidate=candidate, submitted_at__isnull=False).exists()

    intake, created = ClientIntake.objects.update_or_create(
        candidate=candidate,
        defaults={'data': payload, 'submitted_at': timezone.now(), 'is_locked': True},
    )

    # Sync desired_exp_years from ClientIntake into Candidate.desired_years_of_experience
    if payload.get('desired_exp_years') not in (None, ''):
        try:
            from job_discovery.services.experience_detector import parse_candidate_experience_years
            parsed_exp = parse_candidate_experience_years(payload.get('desired_exp_years'))
            if parsed_exp is not None:
                candidate.desired_years_of_experience = int(round(parsed_exp))
                candidate.save(update_fields=['desired_years_of_experience'])
        except Exception:
            pass

    # Candidate registration details are kept pristine and are not mutated by intake sheet submissions.

    # ── Work experiences (sent as experiences array) ──
    if payload.get('experiences') and isinstance(payload['experiences'], list):
        WorkExperience.objects.filter(candidate=candidate).delete()
        for exp in payload['experiences']:
            try:
                s_date = None
                for fmt in ('%Y-%m-%d', '%m/%d/%Y', '%m-%d-%Y'):
                    try:
                        s_date = datetime.strptime(str(exp.get('start_date', '')), fmt).date()
                        break
                    except Exception:
                        continue

                e_date = None
                if exp.get('end_date'):
                    for fmt in ('%Y-%m-%d', '%m/%d/%Y', '%m-%d-%Y'):
                        try:
                            e_date = datetime.strptime(str(exp.get('end_date', '')), fmt).date()
                            break
                        except Exception:
                            continue

                # Map frontend job_type values to model choices
                jt_map = {
                    'Full-time': 'full_time', 'Part-time': 'part_time',
                    'Internship': 'freelance', 'Contract': 'contract',
                    'C2C': 'c2c',
                }
                job_type = jt_map.get(exp.get('job_type', ''), 'full_time')

                if s_date:  # start_date is required by model
                    WorkExperience.objects.create(
                        candidate=candidate,
                        job_title=exp.get('job_title', ''),
                        company_name=exp.get('company_name', ''),
                        company_address=exp.get('company_address', ''),
                        start_date=s_date,
                        end_date=e_date,
                        job_type=job_type,
                        responsibilities=exp.get('responsibilities', ''),
                    )
            except Exception as e:
                print(f"Error saving work experience: {e}")

    # ── Certifications (sent as certifications array) ──
    if payload.get('certifications') and isinstance(payload['certifications'], list):
        Certification.objects.filter(candidate=candidate).delete()
        for cert in payload['certifications']:
            try:
                i_date = None
                for fmt in ('%Y-%m-%d', '%m/%d/%Y', '%m-%d-%Y'):
                    try:
                        i_date = datetime.strptime(str(cert.get('issued_date', '')), fmt).date()
                        break
                    except Exception:
                        continue

                e_date = None
                if cert.get('expires_date'):
                    for fmt in ('%Y-%m-%d', '%m/%d/%Y', '%m-%d-%Y'):
                        try:
                            e_date = datetime.strptime(str(cert.get('expires_date', '')), fmt).date()
                            break
                        except Exception:
                            continue

                if i_date:
                    Certification.objects.create(
                        candidate=candidate,
                        name=cert.get('name', ''),
                        organization=cert.get('organization', ''),
                        issued_date=i_date,
                        expires_date=e_date,
                        credential_url=cert.get('credential_url', ''),
                    )
            except Exception as e:
                print(f"Error saving certification: {e}")
    
    if candidate.status in ('approved', 'intake_pending', 'lead'):
        candidate.status = 'intake_submitted'
    
    candidate.save()
    log_action(request.user, 'intake_submitted', str(candidate.id), 'candidate', {})

    # ── Email: Intake Submitted ──
    cand_name = candidate.user.profile.full_name if hasattr(candidate.user, 'profile') else candidate.user.email
    try:
        if is_reopen_resubmit:
            send_email(
                to=candidate.user.email,
                subject='Intake Form Updates Received – Hyrind',
                html=get_styled_email_html(
                    cand_name,
                    '<p>Your intake form has been submitted and locked successfully.</p>'
                    '<p>Our marketing team will review the updated information. If you have already confirmed the roles, completed payment, or finished any subsequent workflow steps, no further action is required from your side. If not, please complete the remaining steps.</p>',
                    action_label="View Dashboard",
                    action_url="/candidate-dashboard"
                ),
            )
            admin_email = getattr(settings, 'ADMIN_NOTIFICATION_EMAIL', 'hyrind.operations@gmail.com')
            send_email(
                to=admin_email,
                subject=f'Intake Updates Submitted: {cand_name}',
                html=f'<p><strong>{cand_name}</strong> ({candidate.user.email}) has submitted updates to their intake form.</p>'
                     f'<p><a href="{settings.SITE_URL}/admin-dashboard/candidates/{candidate.id}">Review in Admin</a></p>',
                email_type='admin_notification'
            )
        else:
            send_email(
                to=candidate.user.email,
                subject='Intake Form Submitted Successfully – Hyrind',
                html=get_styled_email_html(
                    cand_name,
                    '<p>Your intake form has been submitted and locked successfully.</p>'
                    '<p>Our team will now review your profile and suggest relevant roles for your marketing.</p>'
                    '<p>You will receive a notification once roles are published for your review.</p>',
                    action_label="View Dashboard",
                    action_url="/candidate-dashboard"
                ),
            )
            admin_email = getattr(settings, 'ADMIN_NOTIFICATION_EMAIL', 'hyrind.operations@gmail.com')
            send_email(
                to=admin_email,
                subject=f'Intake Submitted: {cand_name}',
                html=f'<p><strong>{cand_name}</strong> ({candidate.user.email}) has submitted their intake form.</p>'
                     f'<p><a href="{settings.SITE_URL}/admin-dashboard/candidates/{candidate.id}">Review in Admin</a></p>',
                email_type='admin_notification'
            )
    except Exception:
        pass  # Non-critical

    return Response(ClientIntakeSerializer(intake).data)


# ─── Roles ───

@api_view(['GET'])
@permission_classes([IsApproved])
def role_list(request, candidate_id):
    roles = RoleSuggestion.objects.filter(candidate_id=candidate_id)
    return Response(RoleSuggestionSerializer(roles, many=True).data)


@api_view(['POST'])
@permission_classes([IsRecruiter])
def add_role(request, candidate_id):
    try:
        candidate = Candidate.objects.get(id=candidate_id)
    except Candidate.DoesNotExist:
        return Response({'error': 'Candidate not found'}, status=status.HTTP_404_NOT_FOUND)

    if not _has_recruiter_candidate_access(request.user, candidate.id):
        return Response({'error': 'You are not assigned to manage this candidate.'}, status=status.HTTP_403_FORBIDDEN)

    data = request.data.copy()
    data['candidate'] = candidate_id
    data['suggested_by'] = request.user.id
    cleaned_title = _strip_role_prefix(data.get('role_title', ''))
    if not cleaned_title:
        return Response({'error': 'role_title is required'}, status=status.HTTP_400_BAD_REQUEST)
    data['role_title'] = cleaned_title

    if RoleSuggestion.objects.filter(candidate_id=candidate_id, role_title__iexact=cleaned_title).exists():
        return Response(
            {'error': f"Role '{cleaned_title}' already exists for this candidate."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    proposed_role_id = data.get('delete_proposed_role_id')

    serializer = RoleSuggestionSerializer(data=data)
    serializer.is_valid(raise_exception=True)

    explicit_confirmed = request.data.get('candidate_confirmed')
    should_auto_confirm = (
        bool(proposed_role_id)
        or explicit_confirmed is True
        or (explicit_confirmed is None and candidate.status in POST_CONFIRM_ROLE_STATUSES)
    )
    if should_auto_confirm:
        serializer.validated_data['candidate_confirmed'] = True
        serializer.validated_data['confirmed_at'] = timezone.now()
    elif explicit_confirmed is False:
        serializer.validated_data['candidate_confirmed'] = False
        serializer.validated_data['confirmed_at'] = None

    role_obj = serializer.save()

    if proposed_role_id:
        RoleConfirmation.objects.filter(id=proposed_role_id, candidate_id=candidate_id).delete()

    log_action(request.user, 'role_added', str(role_obj.id), 'role_suggestion', {
        'candidate_id': str(candidate_id),
        'role_title': role_obj.role_title,
        'candidate_confirmed': role_obj.candidate_confirmed,
    })
    return Response(serializer.data, status=status.HTTP_201_CREATED)


@api_view(['POST'])
@permission_classes([IsCandidate])
def confirm_roles(request, candidate_id):
    try:
        candidate = Candidate.objects.get(id=candidate_id)
    except Candidate.DoesNotExist:
        return Response({'error': 'Candidate not found'}, status=status.HTTP_404_NOT_FOUND)

    payload = request.data
    decisions = payload.get('decisions', {})
    notes = payload.get('notes', {})
    custom_role = payload.get('custom_role')
    custom_roles = payload.get('custom_roles', [])
    
    for role_id, decision in decisions.items():
        status_val = True if decision == 'accepted' else False if decision == 'declined' else None
        # Save rejection reason note for 'declined' as well as 'change_requested'
        save_note = notes.get(role_id, '') if decision in ('declined', 'change_requested') else None
        RoleSuggestion.objects.filter(id=role_id, candidate_id=candidate_id).update(
            candidate_confirmed=status_val,
            confirmed_at=timezone.now(),
            change_request_note=save_note
        )
    
    if custom_role and custom_role.get('title'):
        RoleConfirmation.objects.create(
            candidate_id=candidate_id,
            response='change_requested',
            custom_role_title=custom_role['title'],
            custom_reason=custom_role.get('reason')
        )
        
    if isinstance(custom_roles, list):
        for role in custom_roles:
            if role.get('title'):
                RoleConfirmation.objects.create(
                    candidate_id=candidate_id,
                    response='change_requested',
                    custom_role_title=role['title'],
                    custom_reason=role.get('reason')
                )

    if candidate.status in ('roles_suggested', 'roles_published', 'intake_submitted'):
        from billing.models import Payment
        has_paid = False
        try:
            if hasattr(candidate, 'subscription') and candidate.subscription and candidate.subscription.status in ('active', 'expiring_soon'):
                has_paid = True
        except Exception:
            pass
        if not has_paid and Payment.objects.filter(candidate=candidate, status='completed').exists():
            has_paid = True

        if has_paid:
            if candidate.credentials.exists():
                candidate.status = 'active_marketing'
            else:
                candidate.status = 'payment_completed'
        else:
            candidate.status = 'payment_pending'
        candidate.save()
        
    # AUTOMATION: Ensure the $400 subscription exists
    ensure_default_subscription(candidate)

    # ── Email: Roles Confirmed by Candidate ──
    cand_name = candidate.user.profile.full_name if hasattr(candidate.user, 'profile') else candidate.user.email
    try:
        from billing.models import Payment
        has_paid = Payment.objects.filter(candidate=candidate, status='completed', payment_type='monthly_service').exists()

        if has_paid:
            # Candidate has already paid, send clean selections confirmation email without payment reference
            send_email(
                to=candidate.user.email,
                subject='Role Selections Confirmed – Hyrind',
                html=get_styled_email_html(
                    cand_name,
                    '<p>Your updated role selections have been confirmed successfully.</p>'
                    '<p>Our marketing team will review the updated information. If you have already completed payment or subsequent workflow steps, no further action is required from your side. If not, please complete.</p>',
                    action_label="View Dashboard",
                    action_url="/candidate-dashboard"
                ),
            )
            admin_email = getattr(settings, 'ADMIN_NOTIFICATION_EMAIL', 'hyrind.operations@gmail.com')
            send_email(
                to=admin_email,
                subject=f'Roles Updated: {cand_name}',
                html=f'<p><strong>{cand_name}</strong> ({candidate.user.email}) has updated their role selections.</p>'
                     f'<p><a href="{settings.SITE_URL}/admin-dashboard/candidates/{candidate.id}">View in Admin</a></p>',
                email_type='admin_notification'
            )
        else:
            # Original onboarding/payment email
            send_email(
                to=candidate.user.email,
                subject='Role Selections Confirmed – Hyrind',
                html=get_styled_email_html(
                    cand_name,
                    '<p>Your role selections have been confirmed successfully.</p>'
                    '<p>Your next step is to complete your payment to proceed with the onboarding process.</p>',
                    action_label="Proceed to Payment",
                    action_url="/candidate-dashboard"
                ),
            )
            admin_email = getattr(settings, 'ADMIN_NOTIFICATION_EMAIL', 'hyrind.operations@gmail.com')
            send_email(
                to=admin_email,
                subject=f'Roles Confirmed: {cand_name}',
                html=f'<p><strong>{cand_name}</strong> ({candidate.user.email}) has confirmed their role selections.</p>'
                     f'<p><a href="{settings.SITE_URL}/admin-dashboard/candidates/{candidate.id}">View in Admin</a></p>',
                email_type='admin_notification'
            )
    except Exception:
        pass

    return Response({'message': 'Roles confirmed'})


@api_view(['GET'])
@permission_classes([IsApproved])
def proposed_roles(request, candidate_id):
    """Return candidate-proposed custom roles (RoleConfirmation with custom_role_title set)."""
    confirmations = RoleConfirmation.objects.filter(
        candidate_id=candidate_id,
        custom_role_title__isnull=False
    ).exclude(custom_role_title='').order_by('-responded_at')
    return Response(RoleConfirmationSerializer(confirmations, many=True).data)

@api_view(['DELETE'])
@permission_classes([IsRecruiter])
def delete_proposed_role(request, candidate_id, role_id):
    try:
        RoleConfirmation.objects.get(id=role_id, candidate_id=candidate_id).delete()
        return Response({'message': 'Proposed role deleted'})
    except RoleConfirmation.DoesNotExist:
        return Response({'error': 'Proposed role not found'}, status=404)


@api_view(['DELETE'])
@permission_classes([IsRecruiter])
def delete_role(request, candidate_id, role_id):
    if not _has_recruiter_candidate_access(request.user, candidate_id):
        return Response({'error': 'You are not assigned to manage this candidate.'}, status=status.HTTP_403_FORBIDDEN)
    try:
        role = RoleSuggestion.objects.get(id=role_id, candidate_id=candidate_id)
        deleted_title = role.role_title
        role.delete()
        log_action(request.user, 'role_deleted', str(role_id), 'role_suggestion', {
            'candidate_id': str(candidate_id),
            'role_title': deleted_title,
        })
        return Response({'message': 'Suggested role deleted'})
    except RoleSuggestion.DoesNotExist:
        return Response({'error': 'Suggested role not found'}, status=404)


@api_view(['PUT', 'PATCH'])
@permission_classes([IsRecruiter])
def update_role(request, candidate_id, role_id):
    if not _has_recruiter_candidate_access(request.user, candidate_id):
        return Response({'error': 'You are not assigned to manage this candidate.'}, status=status.HTTP_403_FORBIDDEN)
    try:
        role = RoleSuggestion.objects.get(id=role_id, candidate_id=candidate_id)
        if 'role_title' in request.data:
            cleaned_title = _strip_role_prefix(request.data.get('role_title'))
            if not cleaned_title:
                return Response({'error': 'role_title cannot be empty'}, status=status.HTTP_400_BAD_REQUEST)
            if RoleSuggestion.objects.filter(candidate_id=candidate_id, role_title__iexact=cleaned_title).exclude(id=role_id).exists():
                return Response({'error': f"Role '{cleaned_title}' already exists for this candidate."}, status=status.HTTP_400_BAD_REQUEST)
            role.role_title = cleaned_title
        if 'description' in request.data:
            role.description = request.data.get('description', role.description)
        if 'candidate_confirmed' in request.data:
            val = request.data.get('candidate_confirmed')
            if val is None:
                role.candidate_confirmed = None
                role.confirmed_at = None
            else:
                role.candidate_confirmed = bool(val)
                role.confirmed_at = timezone.now() if role.candidate_confirmed else None
        role.save()
        log_action(request.user, 'role_updated', str(role.id), 'role_suggestion', {
            'candidate_id': str(candidate_id),
            'role_title': role.role_title,
            'candidate_confirmed': role.candidate_confirmed,
        })
        return Response(RoleSuggestionSerializer(role).data)
    except RoleSuggestion.DoesNotExist:
        return Response({'error': 'Suggested role not found'}, status=404)




@api_view(['POST'])
@permission_classes([IsAdmin])
def reopen_intake(request, candidate_id):
    try:
        intake = ClientIntake.objects.get(candidate_id=candidate_id)
        intake.is_locked = False
        intake.save()
        
        try:
            candidate = Candidate.objects.get(id=candidate_id)
            if candidate.status in ('intake_submitted', 'roles_suggested', 'roles_published', 'payment_pending', 'approved'):
                candidate.status = 'approved'
                candidate.save()
            
            # Send email and notification to candidate
            cand_name = candidate.user.profile.full_name if hasattr(candidate.user, 'profile') else candidate.user.email
            send_email(
                to=candidate.user.email,
                subject='Your Intake Form Has Been Reopened',
                html=get_styled_email_html(
                    cand_name,
                    '<p>Your intake form has been reopened by the administrator for updates.</p>'
                    '<p>Please log in to your dashboard to review and update your intake sheet details.</p>',
                    action_label="Update Intake",
                    action_url="/candidate-dashboard/intake"
                )
            )
            create_notification(
                user=candidate.user,
                title='Intake Form Reopened',
                message='Your intake form has been reopened by admin for updates.',
                link='/candidate-dashboard/intake'
            )
        except Exception:
            pass
            
        log_action(request.user, 'intake_reopened', str(candidate_id), 'intake', {})
        return Response({'message': 'Intake reopened'})
    except ClientIntake.DoesNotExist:
        return Response({'error': 'Not found'}, status=404)


@api_view(['POST'])
@permission_classes([IsRecruiter])
def reopen_roles(request, candidate_id):
    try:
        RoleSuggestion.objects.filter(candidate_id=candidate_id).update(
            candidate_confirmed=None,
            confirmed_at=None,
            change_request_note=None
        )
        try:
            candidate = Candidate.objects.get(id=candidate_id)
            # Check if they have already completed payment
            has_paid = False
            try:
                if hasattr(candidate, 'subscription') and candidate.subscription and candidate.subscription.status in ('active', 'expiring_soon'):
                    has_paid = True
            except Exception:
                pass
            from billing.models import Payment
            if not has_paid and Payment.objects.filter(candidate=candidate, status='completed').exists():
                has_paid = True

            if not has_paid and candidate.status not in ('placed_closed', 'cancelled', 'lead', 'approved', 'pending_approval'):
                candidate.status = 'intake_submitted'
                candidate.save()
                
            # Send email and notification to candidate
            cand_name = candidate.user.profile.full_name if hasattr(candidate.user, 'profile') else candidate.user.email
            send_email(
                to=candidate.user.email,
                subject='Your Role Selection Has Been Reopened',
                html=get_styled_email_html(
                    cand_name,
                    '<p>Your role selection form has been reopened by the administrator for changes.</p>'
                    '<p>Please log in to your dashboard to review and update your suggested roles confirmation.</p>',
                    action_label="Review Roles",
                    action_url="/candidate-dashboard/roles"
                )
            )
            create_notification(
                user=candidate.user,
                title='Role Selection Reopened',
                message='Your role selection has been reopened by admin for changes.',
                link='/candidate-dashboard/roles'
            )
        except Exception:
            pass
        log_action(request.user, 'roles_reopened', str(candidate_id), 'roles', {})
        return Response({'message': 'Roles reopened and status reset'})
    except Candidate.DoesNotExist:
        return Response({'error': 'Not found'}, status=404)


# ─── Credentials ───

@api_view(['GET'])
@permission_classes([IsApproved])
def credentials(request, candidate_id):
    try:
        candidate = Candidate.objects.get(id=candidate_id)
    except Candidate.DoesNotExist:
        return Response({'error': 'Not found'}, status=status.HTTP_404_NOT_FOUND)
        
    versions = list(CredentialVersion.objects.filter(candidate_id=candidate_id).select_related('edited_by__profile'))
    for v in versions:
        if isinstance(v.data, dict):
            sync_credential_keys(v.data, candidate=candidate)
    return Response(CredentialVersionSerializer(versions, many=True).data)


def validate_credential_data(data):
    """Validate credential form — aligned with CandidateCredentialsPage.tsx field names."""
    errors = {}

    # Required fields matching the frontend form
    required_fields = {
        'email': 'Email Address',
        'full_name': 'Full Name',
        'phone_number': 'Phone Number',
        'location': 'Location',
        'personal_email': 'Personal Email',
        'preferred_roles': 'Preferred Job Roles',
        'preferred_locations': 'Preferred Locations',
        'linkedin_id': 'LinkedIn Login ID',
        'linkedin_pass': 'LinkedIn Password',
    }
    for field, label in required_fields.items():
        val = data.get(field)
        if not val or (isinstance(val, str) and not val.strip()):
            errors[field] = f"{label} is required"

    # Date validations
    if not data.get('bachelors_grad_date'):
        errors['bachelors_grad_date'] = "Bachelor's Graduation Date is required"
    if not data.get('opt_start_date'):
        errors['opt_start_date'] = "OPT Start Date is required"

    return errors


def sync_credential_keys(data, payload=None, candidate=None):
    mappings = [
        ('full_name', 'full_legal_name'),
        ('phone_number', 'phone'),
        ('location', 'location_city_state'),
        ('preferred_roles', 'preferred_job_roles'),
        ('linkedin_id', 'linkedin_login_id'),
        ('linkedin_pass', 'linkedin_password'),
        ('indeed_id', 'indeed_login_id'),
        ('indeed_pass', 'indeed_password'),
        ('dice_id', 'dice_login_id'),
        ('dice_pass', 'dice_password'),
        ('monster_id', 'monster_login_id'),
        ('monster_pass', 'monster_password'),
        ('ziprecruiter_id', 'ziprecruiter_login_id'),
        ('ziprecruiter_pass', 'ziprecruiter_password'),
        ('bachelors_grad_date', 'bachelors_graduation_date'),
        ('masters_grad_date', 'masters_graduation_date'),
        ('email', 'shared_email'),
        ('opt_offer_submitted', 'opt_offer_letter_submitted'),
    ]
    payload = payload or {}
    
    # First, apply fallback from candidate model if available
    if candidate:
        if not data.get('full_name') and not data.get('full_legal_name'):
            cand_name = candidate.user.profile.full_name if hasattr(candidate.user, 'profile') else ''
            if cand_name:
                data['full_name'] = cand_name
                data['full_legal_name'] = cand_name
        
        if not data.get('phone_number') and not data.get('phone'):
            cand_phone = candidate.user.profile.phone if hasattr(candidate.user, 'profile') else ''
            if cand_phone:
                data['phone_number'] = cand_phone
                data['phone'] = cand_phone
                
        if not data.get('email') and not data.get('shared_email'):
            cand_email = candidate.user.email
            data['email'] = cand_email
            data['shared_email'] = cand_email
            
        if not data.get('linkedin_url'):
            data['linkedin_url'] = candidate.linkedin_url or (candidate.user.profile.linkedin_url if hasattr(candidate.user, 'profile') else '')
            
    for key1, key2 in mappings:
        in_payload1 = key1 in payload
        in_payload2 = key2 in payload
        
        if in_payload1 and not in_payload2:
            data[key2] = data.get(key1)
        elif in_payload2 and not in_payload1:
            data[key1] = data.get(key2)
        else:
            val1 = data.get(key1)
            val2 = data.get(key2)
            if val1 and (val2 is None or val2 == ''):
                data[key2] = val1
            elif val2 and (val1 is None or val1 == ''):
                data[key1] = val2


@api_view(['POST'])
@permission_classes([IsApproved])
def upsert_credential(request, candidate_id):
    try:
        candidate = Candidate.objects.get(id=candidate_id)
    except Candidate.DoesNotExist:
        return Response({'error': 'Not found'}, status=status.HTTP_404_NOT_FOUND)

    # Accept both { data: {...} } and flat submission
    payload = request.data.get('data') if 'data' in request.data else request.data

    last_version = CredentialVersion.objects.filter(candidate=candidate).order_by('-version').first()

    # 1. Fetch previous version and merge
    merged_payload = {}
    if last_version and isinstance(last_version.data, dict):
        merged_payload.update(last_version.data)
    if isinstance(payload, dict):
        merged_payload.update(payload)
    else:
        merged_payload = payload

    # 2. Synchronize key mapping bidirectionally
    if isinstance(merged_payload, dict):
        sync_credential_keys(merged_payload, payload if isinstance(payload, dict) else None, candidate)
        # Clear offer letter if "Is OPT Offer Submitted" is not "yes"
        opt_offer = merged_payload.get('opt_offer_submitted') or merged_payload.get('opt_offer_letter_submitted')
        if opt_offer != 'yes':
            merged_payload['offer_letter_url'] = None
            merged_payload['opt_offer_letter_url'] = None

    # 3. Validate the merged and normalized credential data
    validation_errors = validate_credential_data(merged_payload)
    if validation_errors:
        return Response({
            'error': 'Validation failed',
            'validation_errors': validation_errors
        }, status=status.HTTP_400_BAD_REQUEST)

    # If the candidate status is not submitted/finalized yet, we are still on the initial version (v1).
    # Reuse/overwrite the existing last_version if one exists, to keep it as version 1.
    post_credentials_statuses = (
        'credentials_submitted', 'active_marketing', 'paused', 
        'on_hold', 'past_due', 'cancelled', 'placed_closed'
    )
    if last_version and candidate.status not in post_credentials_statuses:
        last_version.data = merged_payload
        last_version.edited_by = request.user
        last_version.created_at = timezone.now()
        last_version.save()
        cred = last_version
        new_version = cred.version
    else:
        new_version = (last_version.version + 1) if last_version else 1
        cred = CredentialVersion.objects.create(
            candidate=candidate,
            data=merged_payload,
            edited_by=request.user,
            version=new_version,
        )

    # ── Sync key fields from credential data to top-level Candidate model ──
    if merged_payload.get('personal_email'):
        candidate.personal_email = merged_payload['personal_email']
    if merged_payload.get('location'):
        candidate.current_location = merged_payload['location']
    if merged_payload.get('preferred_locations'):
        candidate.preferred_locations = merged_payload['preferred_locations']
    if merged_payload.get('linkedin_id'):
        # Store LinkedIn ID as the linkedin_url field (best match in current model)
        candidate.linkedin_url = merged_payload['linkedin_id']

    # Date field sync — frontend uses bachelors_grad_date / masters_grad_date
    date_map = {
        'bachelors_grad_date': 'bachelors_graduation_date',
        'masters_grad_date': 'masters_graduation_date',
        'opt_start_date': 'opt_start_date',
        'first_entry_us': 'first_entry_us',
    }
    for payload_key, model_attr in date_map.items():
        if merged_payload.get(payload_key):
            for fmt in ('%Y-%m-%d', '%m/%d/%Y', '%m-%d-%Y'):
                try:
                    setattr(candidate, model_attr, datetime.strptime(str(merged_payload[payload_key]), fmt).date())
                    break
                except Exception:
                    continue

    if candidate.status in ('payment_completed', 'roles_confirmed', 'pending_payment'):
        candidate.status = 'credentials_submitted'
        candidate.save(update_fields=['status', 'personal_email', 'current_location', 'preferred_locations',
                                      'linkedin_url', 'bachelors_graduation_date',
                                      'masters_graduation_date', 'opt_start_date', 'first_entry_us'])
    else:
        candidate.save(update_fields=['personal_email', 'current_location', 'preferred_locations', 'linkedin_url',
                                      'bachelors_graduation_date', 'masters_graduation_date',
                                      'opt_start_date', 'first_entry_us'])

    log_action(request.user, 'credential_edit', str(candidate.id), 'credential', {'version': new_version})

    # ── Email: Credential Submitted/Updated ──
    cand_name = candidate.user.profile.full_name if hasattr(candidate.user, 'profile') else candidate.user.email
    try:
        if new_version > 1:
            send_email(
                to=candidate.user.email,
                subject='Credential Details Updated – Hyrind',
                html=get_styled_email_html(
                    cand_name,
                    f'<p>Your credential details have been updated successfully (Version {new_version}).</p>'
                    '<p>Our marketing team will use these updated credentials for active and upcoming job applications.</p>',
                    action_label="View Dashboard",
                    action_url="/candidate-dashboard"
                ),
            )
            admin_email = getattr(settings, 'ADMIN_NOTIFICATION_EMAIL', 'hyrind.operations@gmail.com')
            send_email(
                to=admin_email,
                subject=f'Credentials Updated: {cand_name}',
                html=f'<p><strong>{cand_name}</strong> ({candidate.user.email}) has updated their credential details.</p>'
                     f'<p><strong>Version:</strong> {new_version}</p>'
                     f'<p><a href="{settings.SITE_URL}/admin-dashboard/candidates/{candidate.id}">View in Admin</a></p>',
                email_type='admin_notification'
            )
        else:
            send_email(
                to=candidate.user.email,
                subject='Credentials Submitted – Hyrind',
                html=get_styled_email_html(
                    cand_name,
                    '<p>Your credential intake sheet has been submitted successfully.</p>'
                    '<p>Our marketing team will use the latest version of your credentials for job applications.</p>',
                    action_label="View Dashboard",
                    action_url="/candidate-dashboard"
                ),
            )
            admin_email = getattr(settings, 'ADMIN_NOTIFICATION_EMAIL', 'hyrind.operations@gmail.com')
            send_email(
                to=admin_email,
                subject=f'Credentials Submitted: {cand_name}',
                html=f'<p><strong>{cand_name}</strong> ({candidate.user.email}) has submitted their credential intake sheet.</p>'
                     f'<p><a href="{settings.SITE_URL}/admin-dashboard/candidates/{candidate.id}">View in Admin</a></p>',
                email_type='admin_notification'
            )
    except Exception:
        pass

    return Response(CredentialVersionSerializer(cred).data, status=status.HTTP_201_CREATED)


# ─── Referrals ───

@api_view(['GET', 'POST'])
@permission_classes([IsApproved])
def referrals(request, candidate_id):
    if request.method == 'GET':
        refs = Referral.objects.filter(referrer_id=candidate_id)
        return Response(ReferralSerializer(refs, many=True).data)

    data = request.data.copy()
    serializer = ReferralSerializer(data=data)
    serializer.is_valid(raise_exception=True)
    referral = serializer.save(referrer_id=candidate_id)

    # ── Referral Triggers: Emails, Notifications, Audit Logs ──
    try:
        candidate = Candidate.objects.get(id=candidate_id)
        referrer_name = candidate.user.profile.full_name if hasattr(candidate.user, 'profile') else candidate.user.email
        friend_name = referral.friend_name
        friend_email = referral.friend_email

        # 1. Audit Log: referral_submitted
        log_action(request.user, 'referral_submitted', str(referral.id), 'referral', {
            'referrer_id': str(candidate_id),
            'friend_name': friend_name,
            'friend_email': friend_email
        })

        # 2. In-app notifications to admin
        for admin in User.objects.filter(role='admin'):
            try:
                create_notification(
                    user=admin,
                    title='New Referral Received',
                    message=f'{referrer_name} has referred {friend_name} ({friend_email}).',
                    link='/admin-dashboard/referrals'
                )
            except Exception:
                pass

        # 3. Email to referred friend (optional)
        send_email(
            to=friend_email,
            subject='Join HYRIND – You have been referred!',
            html=get_styled_email_html(
                friend_name,
                f'<p>Your friend <strong>{referrer_name}</strong> has referred you to HYRIND, a premier recruitment and career growth platform.</p>'
                f'<p>Join us to explore curated role recommendations, professional training, and direct marketing opportunities.</p>',
                action_label="Join HYRIND",
                action_url="/"
            )
        )

        # 4. Email to admin with referral details
        admin_email = getattr(settings, 'ADMIN_NOTIFICATION_EMAIL', 'hyrind.operations@gmail.com')
        send_email(
            to=admin_email,
            subject='New Referral Received',
            html=f'<p>A new referral has been submitted by candidate <strong>{referrer_name}</strong> ({candidate.user.email}).</p>'
                 f'<p><strong>Referred Friend Details:</strong></p>'
                 f'<ul>'
                 f'<li><strong>Name:</strong> {friend_name}</li>'
                 f'<li><strong>Email:</strong> {friend_email}</li>'
                 f'<li><strong>Phone:</strong> {referral.friend_phone or "N/A"}</li>'
                 f'<li><strong>Referred For:</strong> {referral.referred_for or "N/A"}</li>'
                 f'<li><strong>Note:</strong> {referral.referral_note or "N/A"}</li>'
                 f'</ul>'
                 f'<p><a href="{settings.SITE_URL}/admin-dashboard/referrals">Review Referrals in Admin Portal</a></p>',
            email_type='admin_notification'
        )
    except Exception:
        pass

    return Response(serializer.data, status=status.HTTP_201_CREATED)


# ─── Interviews ───

@api_view(['GET', 'POST', 'PATCH'])
@permission_classes([IsApproved])
def interviews(request, candidate_id):
    # Resolve candidate_id supporting either Candidate UUID or User UUID
    try:
        cand = Candidate.objects.get(id=candidate_id)
    except (Candidate.DoesNotExist, ValueError, ValidationError):
        try:
            cand = Candidate.objects.get(user_id=candidate_id)
            candidate_id = cand.id
        except (Candidate.DoesNotExist, ValueError, ValidationError):
            return Response({'error': 'Candidate profile not found'}, status=status.HTTP_404_NOT_FOUND)

    if request.method == 'GET':
        logs = InterviewLog.objects.filter(candidate=cand).order_by('-updated_at', '-created_at')
        return Response(InterviewLogSerializer(logs, many=True).data)

    if request.method == 'PATCH':
        log_id = request.data.get('id')
        if not log_id:
            return Response({'error': 'Interview log ID is required for update'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            log = InterviewLog.objects.get(id=log_id, candidate=cand)
        except InterviewLog.DoesNotExist:
            return Response({'error': 'Interview log not found'}, status=status.HTTP_404_NOT_FOUND)

        log.updated_by = request.user
        serializer = InterviewLogSerializer(log, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()

        # Sync contact to central Employer Contact Directory
        try:
            from job_discovery.services.employer_directory import sync_interview_contact
            sync_interview_contact(serializer.instance, user=request.user)
        except Exception:
            pass

        # Touch candidate to update updated_at
        try:
            cand.save()
        except Exception:
            pass

        log_action(request.user, 'interview_outcome_update', str(cand.id), 'interview', {'log_id': str(log.id), 'outcome': log.outcome})
        return Response(serializer.data)

    data = request.data.copy()
    data['candidate'] = cand.id
    serializer = InterviewLogSerializer(data=data)
    serializer.is_valid(raise_exception=True)
    serializer.save(submitted_by=request.user)

    # Sync contact to central Employer Contact Directory
    try:
        from job_discovery.services.employer_directory import sync_interview_contact
        sync_interview_contact(serializer.instance, user=request.user)
    except Exception:
        pass

    # Touch candidate to update updated_at
    try:
        cand.save()
    except Exception:
        pass

    return Response(serializer.data, status=status.HTTP_201_CREATED)


# ─── Candidate Payments ───

@api_view(['GET'])
@permission_classes([IsApproved])
def candidate_payments(request, candidate_id):
    # USE THE UPDATED BILLING PAYMENT MODEL INSTEAD OF LEGACY
    payments = Payment.objects.filter(candidate_id=candidate_id).order_by('-created_at')
    return Response(PaymentSerializer(payments, many=True).data)


# ─── Admin Referrals ───

@api_view(['GET'])
@permission_classes([IsAdmin])
def admin_referrals(request):
    refs = Referral.objects.select_related('referrer__user__profile').all().order_by('-created_at')
    data = []
    for ref in refs:
        row = ReferralSerializer(ref).data
        try:
            row['referrer_name'] = ref.referrer.user.profile.full_name
        except Exception:
            row['referrer_name'] = 'Unknown'
        data.append(row)
    return Response(data)


@api_view(['PATCH'])
@permission_classes([IsAdmin])
def update_referral(request, referral_id):
    try:
        ref = Referral.objects.get(id=referral_id)
    except Referral.DoesNotExist:
        return Response({'error': 'Not found'}, status=status.HTTP_404_NOT_FOUND)
    ref_status = request.data.get('status')
    notes_val = request.data.get('notes')
    if ref_status:
        ref.status = ref_status
    if notes_val is not None:
        ref.notes = notes_val
    ref.save()
    row = ReferralSerializer(ref).data
    try:
        row['referrer_name'] = ref.referrer.user.profile.full_name
    except Exception:
        row['referrer_name'] = 'Unknown'
    return Response(row)


# ─── Placement ───

@api_view(['GET', 'POST'])
@permission_classes([IsAdmin])
def placement(request, candidate_id):
    if request.method == 'GET':
        try:
            p = PlacementClosure.objects.get(candidate_id=candidate_id)
            return Response(PlacementClosureSerializer(p).data)
        except PlacementClosure.DoesNotExist:
            return Response({})

    data = request.data.copy()
    data['candidate'] = candidate_id
    
    # Sanitize salary: remove currency symbols, commas, spaces, and extract clean decimal/integer number
    if 'salary' in data:
        salary_val = data['salary']
        if isinstance(salary_val, str):
            import re
            cleaned_salary = salary_val.replace(',', '').replace('$', '').strip()
            match = re.search(r'\d+(?:\.\d+)?', cleaned_salary)
            if match:
                data['salary'] = match.group(0)

    # Map frontend 'notes' to backend 'placement_notes'
    if 'notes' in data and 'placement_notes' not in data:
        data['placement_notes'] = data['notes']

    # Normalize choice fields to lowercase
    if 'everified_employer' in data and isinstance(data['everified_employer'], str):
        data['everified_employer'] = data['everified_employer'].lower().strip()
    if 'h1b_sponsorship_willing' in data and isinstance(data['h1b_sponsorship_willing'], str):
        data['h1b_sponsorship_willing'] = data['h1b_sponsorship_willing'].lower().strip()
    
    is_update = False
    instance = None
    try:
        instance = PlacementClosure.objects.get(candidate_id=candidate_id)
        is_update = True
        serializer = PlacementClosureSerializer(instance, data=data, partial=True)
    except PlacementClosure.DoesNotExist:
        serializer = PlacementClosureSerializer(data=data)
        
    serializer.is_valid(raise_exception=True)

    if is_update and instance:
        # Audit history tracking
        from .models import PlacementAuditLog
        fields_to_track = [
            'company_name', 'role_title', 'salary', 'start_date', 'hr_name', 'hr_email',
            'hr_phone', 'interviewer_email', 'bgv_company_name', 'offer_letter_url',
            'placement_notes', 'everified_employer', 'h1b_sponsorship_willing', 'additional_contacts'
        ]
        changes = {}
        for f in fields_to_track:
            old_val = getattr(instance, f, None)
            new_val = serializer.validated_data.get(f, old_val)
            if str(old_val) != str(new_val):
                changes[f] = {'old': old_val, 'new': new_val}

        if changes:
            PlacementAuditLog.objects.create(
                placement=instance,
                changed_by=request.user,
                changes=changes,
                change_reason=request.data.get('change_reason', 'Edited placement details via Case Closure Form')
            )
        serializer.save(updated_by=request.user)
        log_action(request.user, 'placement_updated', str(candidate_id), 'candidate', changes)
    else:
        serializer.save(closed_by=request.user)
        Candidate.objects.filter(id=candidate_id).update(status='placed_closed')
        log_action(request.user, 'placement_closed', str(candidate_id), 'candidate', data)

    # Sync employer information and contacts to central Employer Intelligence
    try:
        from job_discovery.services.employer_directory import sync_case_closure_contacts
        sync_case_closure_contacts(serializer.instance, user=request.user)
    except Exception as emp_err:
        logger.error(f"[CaseClosure] Failed to sync to employer directory: {emp_err}", exc_info=True)

    # ── Placement Closure Emails (Only on initial placement creation, not on edits) ──
    if not is_update:
        try:
            candidate = Candidate.objects.get(id=candidate_id)
            cand_name = candidate.user.profile.full_name if hasattr(candidate.user, 'profile') else candidate.user.email
            
            # 1. Send Congratulations email to Candidate
            send_email(
                to=candidate.user.email,
                subject='Congratulations – Your Placement Has Been Confirmed',
                html=get_styled_email_html(
                    cand_name,
                    f'<p>Fantastic news! Your placement at <strong>{serializer.data.get("company_name", "your new employer")}</strong> as a <strong>{serializer.data.get("role_title", "Placed Role")}</strong> has been confirmed.</p>'
                    f'<p>We are incredibly proud of your achievement and wish you all the best in your new career journey!</p>'
                    f'<p>Thank you for partnering with HYRIND.</p>',
                    action_label="Go to Portal",
                    action_url="/"
                )
            )

            # 2. Send placement confirmation to Admin team
            admin_email = getattr(settings, 'ADMIN_NOTIFICATION_EMAIL', 'hyrind.operations@gmail.com')
            send_email(
                to=admin_email,
                subject='Congratulations – Your Placement Has Been Confirmed',
                html=f'<p><strong>Placement Closure Confirmed</strong></p>'
                     f'<p>Candidate: {cand_name} ({candidate.user.email})</p>'
                     f'<p>Employer: {serializer.data.get("company_name")}</p>'
                     f'<p>Role: {serializer.data.get("role_title")}</p>'
                     f'<p>Salary: {serializer.data.get("salary")} {serializer.data.get("currency")}</p>'
                     f'<p>Start Date: {serializer.data.get("start_date")}</p>'
                     f'<p><a href="{settings.SITE_URL}/admin-dashboard/candidates/{candidate.id}">View Candidate in Admin</a></p>',
                email_type='admin_notification'
            )
        except Exception:
            pass
    return Response(serializer.data, status=status.HTTP_200_OK if is_update else status.HTTP_201_CREATED)


@api_view(['GET'])
@permission_classes([IsAdmin])
def admin_activity_report(request):
    """Export summary of candidate activity for admin dashboard."""
    from recruiters.models import RecruiterAssignment, JobLinkEntry
    from .models import InterviewLog, TrainingScheduleClick
    
    candidates = Candidate.objects.select_related('user__profile').all()
    
    report_data = []
    for c in candidates:
        # Get active recruiters
        recruiters = RecruiterAssignment.objects.filter(candidate=c, is_active=True).select_related('recruiter__profile')
        recruiter_names = ", ".join([
            r.recruiter.profile.full_name if hasattr(r.recruiter, 'profile') and r.recruiter.profile.full_name 
            else r.recruiter.email 
            for r in recruiters
        ])
        
        # Total submissions (JobLinkEntry)
        total_submissions = JobLinkEntry.objects.filter(candidate=c).count()
        
        # Total interviews (InterviewLog records)
        total_interviews = InterviewLog.objects.filter(candidate=c).count()
        
        # Training clicks
        training_clicks = TrainingScheduleClick.objects.filter(candidate=c).count()
        
        report_data.append({
            'candidate_name': c.user.profile.full_name if hasattr(c.user, 'profile') and c.user.profile.full_name else c.user.email,
            'email': c.user.email,
            'assigned_recruiters': recruiter_names,
            'status': c.status,
            'total_submissions': total_submissions,
            'total_interviews': total_interviews,
            'training_clicks': training_clicks,
            'created_at': c.created_at.strftime('%Y-%m-%d %H:%M') if c.created_at else "",
        })
        
    return Response(report_data)


@api_view(['GET'])
@permission_classes([IsAdmin])
def general_enquiry_list(request):
    qs = GeneralEnquiry.objects.all()
    
    # Status Filter
    status_filter = request.query_params.get('status')
    if status_filter:
        qs = qs.filter(status=status_filter)
        
    # Search Filter
    search = request.query_params.get('search', '').strip()
    if search:
        qs = qs.filter(
            Q(name__icontains=search) |
            Q(email__icontains=search) |
            Q(phone__icontains=search) |
            Q(message__icontains=search)
        )
        
    # Sorting
    ordering = request.query_params.get('ordering', '-created_at')
    if ordering == 'display_id':
        ordering = 'seq_number'
    elif ordering == '-display_id':
        ordering = '-seq_number'
        
    valid_fields = ['name', '-name', 'email', '-email', 'phone', '-phone', 'status', '-status', 'created_at', '-created_at', 'seq_number', '-seq_number']
    if ordering in valid_fields:
        qs = qs.order_by(ordering)
    else:
        qs = qs.order_by('-created_at')
        
    # Pagination
    total = qs.count()
    page = int(request.query_params.get('page', 0))
    page_size = int(request.query_params.get('page_size', 0))
    if page > 0 and page_size > 0:
        start = (page - 1) * page_size
        data = GeneralEnquirySerializer(qs[start:start + page_size], many=True).data
        return Response({'total': total, 'results': data})
        
    return Response(GeneralEnquirySerializer(qs, many=True).data)


@api_view(['GET', 'PATCH', 'DELETE'])
@permission_classes([IsAdmin])
def general_enquiry_detail(request, enquiry_id):
    try:
        enquiry = GeneralEnquiry.objects.get(id=enquiry_id)
    except GeneralEnquiry.DoesNotExist:
        return Response({'error': 'Not found'}, status=status.HTTP_404_NOT_FOUND)
        
    if request.method == 'GET':
        return Response(GeneralEnquirySerializer(enquiry).data)
        
    elif request.method == 'PATCH':
        serializer = GeneralEnquirySerializer(enquiry, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        
        # Log action in audit logs
        log_action(request.user, 'general_enquiry_updated', str(enquiry.id), 'general_enquiry', request.data)
        return Response(serializer.data)
        
    elif request.method == 'DELETE':
        enquiry.delete()
        log_action(request.user, 'general_enquiry_deleted', str(enquiry.id), 'general_enquiry', {'name': enquiry.name, 'email': enquiry.email})
        return Response({'message': 'Enquiry deleted'})

