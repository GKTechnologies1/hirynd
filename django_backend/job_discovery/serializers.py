from rest_framework import serializers
from datetime import datetime
from .models import (
    ScraperExecution, DiscoveredJob, CompanyVisaHistory, CompanyAlias,
    RecruiterJobAssignment, ScraperCostRecord, EmployerPlacement, EmployerContact
)


class EmployerContactSerializer(serializers.ModelSerializer):
    created_by_email = serializers.SerializerMethodField()

    class Meta:
        model = EmployerContact
        fields = [
            'id', 'company', 'name', 'email', 'email_norm', 'role_designation',
            'phone_number', 'source', 'notes', 'created_by', 'created_by_email', 'created_at'
        ]

    def get_created_by_email(self, obj):
        return obj.created_by.email if obj.created_by else None


class EmployerPlacementSerializer(serializers.ModelSerializer):
    candidate_id = serializers.SerializerMethodField()
    candidate_email = serializers.SerializerMethodField()
    hr_name = serializers.SerializerMethodField()
    hr_email = serializers.SerializerMethodField()
    hr_phone = serializers.SerializerMethodField()
    interviewer_email = serializers.SerializerMethodField()
    bgv_company_name = serializers.SerializerMethodField()
    everified_employer = serializers.SerializerMethodField()
    h1b_sponsorship_willing = serializers.SerializerMethodField()
    additional_contacts = serializers.SerializerMethodField()
    source = serializers.SerializerMethodField()
    closed_by_email = serializers.SerializerMethodField()

    class Meta:
        model = EmployerPlacement
        fields = [
            'id', 'company', 'placement_closure', 'candidate_name', 'candidate_id',
            'candidate_email', 'role_title', 'offer_salary', 'currency', 'start_date',
            'hr_contact', 'hr_name', 'hr_email', 'hr_phone', 'interviewer_email',
            'bgv_company_name', 'everified_employer', 'h1b_sponsorship_willing',
            'additional_contacts', 'verification_status', 'offer_letter_url',
            'notes', 'source', 'closed_by_email', 'created_at'
        ]

    def get_candidate_id(self, obj):
        if obj.placement_closure and obj.placement_closure.candidate:
            return str(obj.placement_closure.candidate.id)
        return None

    def get_candidate_email(self, obj):
        if obj.placement_closure and obj.placement_closure.candidate and hasattr(obj.placement_closure.candidate, 'user'):
            return obj.placement_closure.candidate.user.email
        return None

    def get_hr_name(self, obj):
        if obj.placement_closure:
            return obj.placement_closure.hr_name or None
        return None

    def get_hr_email(self, obj):
        if obj.placement_closure:
            return obj.placement_closure.hr_email or obj.hr_contact
        return obj.hr_contact

    def get_hr_phone(self, obj):
        if obj.placement_closure:
            return obj.placement_closure.hr_phone or None
        return None

    def get_interviewer_email(self, obj):
        if obj.placement_closure:
            return obj.placement_closure.interviewer_email or None
        return None

    def get_bgv_company_name(self, obj):
        if obj.placement_closure:
            return obj.placement_closure.bgv_company_name or None
        return None

    def get_everified_employer(self, obj):
        if obj.placement_closure:
            return obj.placement_closure.everified_employer
        return None

    def get_h1b_sponsorship_willing(self, obj):
        if obj.placement_closure:
            return obj.placement_closure.h1b_sponsorship_willing
        return None

    def get_additional_contacts(self, obj):
        if obj.placement_closure:
            return obj.placement_closure.additional_contacts or []
        return []

    def get_source(self, obj):
        return 'Case Closure Form' if obj.placement_closure else 'Direct Record'

    def get_closed_by_email(self, obj):
        if obj.placement_closure and obj.placement_closure.closed_by:
            return obj.placement_closure.closed_by.email
        return None


class CompanyVisaHistorySerializer(serializers.ModelSerializer):
    aliases = serializers.SerializerMethodField()
    placements = EmployerPlacementSerializer(many=True, read_only=True)
    contacts = EmployerContactSerializer(many=True, read_only=True)

    class Meta:
        model = CompanyVisaHistory
        fields = [
            'id', 'company_name', 'company_name_norm', 'h1b_total_filings',
            'h1b_approvals', 'h1b_denials', 'h1b_approval_rate', 'h1b_avg_salary',
            'h1b_last_filing_year', 'perm_total_filings', 'perm_last_year',
            'green_card_sponsor', 'everify_enrolled', 'h1b_sponsorship_willing',
            'h1b_sponsorship_source', 'visa_friendly_score',
            'visa_grade', 'website', 'industry', 'headquarters', 'contact_name',
            'contact_email', 'contact_phone', 'verification_status', 'data_sources',
            'placement_count', 'notes', 'updated_at', 'aliases', 'placements', 'contacts'
        ]

    def get_aliases(self, obj):
        return list(CompanyAlias.objects.filter(target_norm=obj.company_name_norm).values_list('alias_norm', flat=True))

    def to_representation(self, instance):
        data = super().to_representation(instance)
        # Fallback missing company-level contact details to latest placement closure HR contact
        if data.get('placements') and len(data['placements']) > 0:
            latest_plc = data['placements'][0]
            if not data.get('contact_name') and latest_plc.get('hr_name'):
                data['contact_name'] = latest_plc['hr_name']
            if not data.get('contact_email') and latest_plc.get('hr_email'):
                data['contact_email'] = latest_plc['hr_email']
            if not data.get('contact_phone') and latest_plc.get('hr_phone'):
                data['contact_phone'] = latest_plc['hr_phone']
        return data


class ScraperCostRecordSerializer(serializers.ModelSerializer):
    initiated_by_email = serializers.SerializerMethodField()
    apify_console_url = serializers.SerializerMethodField()
    execution_trigger_type = serializers.SerializerMethodField()

    class Meta:
        model = ScraperCostRecord
        fields = [
            'id', 'execution', 'execution_trigger_type', 'initiated_by', 'initiated_by_email',
            'role_name', 'source_portal', 'api_calls', 'cost_usd', 'cost_type', 'provider',
            'run_id', 'apify_console_url', 'items_count', 'created_at'
        ]

    def get_initiated_by_email(self, obj):
        return obj.initiated_by.email if obj.initiated_by else 'System / Anonymous'

    def get_apify_console_url(self, obj):
        rid = (obj.run_id or '').strip()
        if rid and rid != 'ats_direct_public' and (obj.provider or '').lower() == 'apify':
            return f'https://console.apify.com/view/runs/{rid}'
        return None

    def get_execution_trigger_type(self, obj):
        return obj.execution.trigger_type if obj.execution else None


class RecruiterJobAssignmentSerializer(serializers.ModelSerializer):
    recruiter_name = serializers.SerializerMethodField()
    recruiter_email = serializers.CharField(source='recruiter.email', read_only=True)
    job_title = serializers.CharField(source='job.title', read_only=True)
    company_name = serializers.CharField(source='job.company_name', read_only=True)

    class Meta:
        model = RecruiterJobAssignment
        fields = [
            'id', 'job', 'job_title', 'company_name', 'recruiter', 'recruiter_name',
            'recruiter_email', 'assigned_by', 'execution', 'notes', 'created_at'
        ]

    def get_recruiter_name(self, obj):
        if hasattr(obj.recruiter, 'profile') and obj.recruiter.profile and obj.recruiter.profile.full_name:
            return obj.recruiter.profile.full_name
        return obj.recruiter.email.split('@')[0].title()


class ScraperExecutionSerializer(serializers.ModelSerializer):
    triggered_by_email = serializers.SerializerMethodField()
    duration_seconds = serializers.SerializerMethodField()

    class Meta:
        model = ScraperExecution
        fields = [
            'id', 'trigger_type', 'triggered_by', 'triggered_by_email', 'status',
            'config', 'total_roles', 'total_jobs_found', 'total_inserted',
            'total_updated', 'total_duplicates', 'total_cost_usd', 'api_calls_count',
            'error_message', 'started_at', 'completed_at', 'duration_seconds', 'created_at'
        ]

    def get_triggered_by_email(self, obj) -> str:
        if obj.triggered_by:
            return obj.triggered_by.email
        return 'System Scheduler' if obj.trigger_type == 'scheduled' else 'Anonymous'

    def get_duration_seconds(self, obj) -> int:
        if obj.completed_at and obj.started_at:
            return int((obj.completed_at - obj.started_at).total_seconds())
        return 0


def _clean_experience_num(val):
    if val is None:
        return None
    try:
        f = float(val)
        return int(f) if f.is_integer() else f
    except (ValueError, TypeError):
        return val


class DiscoveredJobListSerializer(serializers.ModelSerializer):
    reviewed_by_email = serializers.SerializerMethodField()
    experience_min_years = serializers.SerializerMethodField()
    experience_max_years = serializers.SerializerMethodField()

    class Meta:
        model = DiscoveredJob
        fields = [
            'id', 'job_id', 'title', 'company_name', 'company_name_norm', 'target_role',
            'job_url', 'portal_url', 'direct_apply_url', 'is_easy_apply', 'is_direct_apply',
            'job_description', 'location_raw', 'city', 'state', 'state_code', 'country',
            'is_remote', 'is_hybrid', 'salary_min', 'salary_max', 'salary_currency',
            'salary_period', 'salary_raw', 'employment_type', 'experience_level',
            'experience_min_years', 'experience_max_years', 'experience_raw',
            'source_portal', 'date_posted', 'review_status',
            'is_duplicate', 'canonical_job_id', 'reviewed_by_email',
            'reviewed_at', 'created_at',
            # Visa Intelligence fields
            'visa_matched', 'h1b_sponsor', 'h1b_filings_recent', 'everify_enrolled',
            'green_card_sponsor', 'visa_grade', 'visa_friendly_score',
            'company_match_confidence',
            # Job restrictions / eligibility
            'detected_restrictions'
        ]

    def get_reviewed_by_email(self, obj) -> str:
        return obj.reviewed_by.email if obj.reviewed_by else None

    def get_experience_min_years(self, obj):
        return _clean_experience_num(obj.experience_min_years)

    def get_experience_max_years(self, obj):
        return _clean_experience_num(obj.experience_max_years)


class DiscoveredJobDetailSerializer(serializers.ModelSerializer):
    reviewed_by_email = serializers.SerializerMethodField()
    canonical_job_title = serializers.SerializerMethodField()
    score_factors = serializers.SerializerMethodField()
    experience_min_years = serializers.SerializerMethodField()
    experience_max_years = serializers.SerializerMethodField()

    class Meta:
        model = DiscoveredJob
        fields = [
            'id', 'job_id', 'content_hash', 'title', 'company_name', 'company_name_norm',
            'target_role', 'job_url', 'portal_url', 'direct_apply_url',
            'is_easy_apply', 'is_direct_apply', 'job_description', 'location_raw', 'city',
            'state', 'state_code', 'country', 'is_remote', 'is_hybrid',
            'salary_min', 'salary_max', 'salary_currency', 'salary_period', 'salary_raw',
            'employment_type', 'experience_level', 'experience_min_years', 'experience_max_years', 'experience_raw',
            'source_portal', 'date_posted',
            'execution', 'review_status', 'is_duplicate', 'canonical_job',
            'canonical_job_title', 'reviewed_by', 'reviewed_by_email', 'reviewed_at',
            'review_notes', 'is_active', 'created_at', 'updated_at',
            # Full Visa Intelligence & Explanation
            'visa_matched', 'h1b_sponsor', 'h1b_filings_recent', 'h1b_approvals',
            'h1b_denials', 'h1b_approval_rate', 'h1b_avg_salary', 'perm_filings',
            'green_card_sponsor', 'everify_enrolled', 'visa_grade',
            'visa_friendly_score', 'company_match_confidence', 'score_factors',
            # Job restrictions / eligibility
            'detected_restrictions'
        ]

    def get_reviewed_by_email(self, obj) -> str:
        return obj.reviewed_by.email if obj.reviewed_by else None

    def get_experience_min_years(self, obj):
        return _clean_experience_num(obj.experience_min_years)

    def get_experience_max_years(self, obj):
        return _clean_experience_num(obj.experience_max_years)

    def get_canonical_job_title(self, obj) -> str:
        if obj.canonical_job:
            return f"{obj.canonical_job.title} @ {obj.canonical_job.company_name}"
        return None

    def get_score_factors(self, obj) -> dict:
        from .visa.scoring import compute_visa_score
        res = compute_visa_score(
            h1b_filings=obj.h1b_filings_recent,
            approvals=obj.h1b_approvals,
            denials=obj.h1b_denials,
            perm_filings=obj.perm_filings,
            everify=bool(obj.everify_enrolled),
            year=datetime.now().year if obj.visa_matched else 0,
        )
        return res.get('factors', {})


class DiscoveredJobReviewSerializer(serializers.Serializer):
    review_status = serializers.ChoiceField(choices=DiscoveredJob.REVIEW_STATUS_CHOICES)
    review_notes = serializers.CharField(required=False, allow_blank=True)


class RoleItemSerializer(serializers.Serializer):
    role = serializers.CharField(max_length=150)
    limit = serializers.IntegerField(default=20, min_value=1, max_value=100)


class ScraperRunRequestSerializer(serializers.Serializer):
    roles = serializers.ListField(child=RoleItemSerializer(), min_length=1)
    companies = serializers.ListField(child=serializers.CharField(), required=False)
    sources = serializers.ListField(child=serializers.CharField(), required=False)
    mode = serializers.ChoiceField(choices=['STANDARD', 'VISA_FILTERED'], default='STANDARD', required=False)
    minimum_score = serializers.IntegerField(default=0, min_value=0, max_value=100, required=False)


class ApproveForJobManagementSerializer(serializers.Serializer):
    candidate_id = serializers.UUIDField(required=False, allow_null=True)
    create_job_opening = serializers.BooleanField(default=False)
    notes = serializers.CharField(required=False, allow_blank=True)

