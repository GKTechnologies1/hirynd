import uuid
from unittest.mock import patch, MagicMock
from datetime import datetime, timezone as dt_timezone
from django.test import TestCase
from django.utils import timezone
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient
from rest_framework import status

from job_discovery.models import ScraperExecution, DiscoveredJob, CompanyVisaHistory, CompanyAlias
from job_discovery.scraper.job_parser import NormalizedJob
from job_discovery.services.role_provider import get_eligible_roles, normalize_role_title
from job_discovery.services.scraper_engine import (
    upsert_scraped_job, execute_scraping_run
)
from job_discovery.services.scheduler import run_scheduled_job_discovery
from candidates.models import Candidate, RoleSuggestion
from jobs.models import JobOpening
from recruiters.models import JobLinkEntry, RecruiterAssignment

User = get_user_model()


class JobDiscoveryTestSuite(TestCase):
    def setUp(self):
        self.client = APIClient()

        # Create Admin user
        self.admin_user = User.objects.create_user(
            email='admin_test@hyrind.com',
            password='TestPassword123!',
            role='admin',
            approval_status='approved',
            is_staff=True,
        )

        # Create Recruiter user
        self.recruiter_user = User.objects.create_user(
            email='recruiter_test@hyrind.com',
            password='TestPassword123!',
            role='recruiter',
            approval_status='approved',
        )

        # Create Candidate user
        self.candidate_user = User.objects.create_user(
            email='candidate_test@hyrind.com',
            password='TestPassword123!',
            role='candidate',
            approval_status='approved',
        )
        self.candidate = Candidate.objects.create(
            user=self.candidate_user,
            status='active_marketing'
        )

        # Populate a sample candidate role
        RoleSuggestion.objects.create(
            candidate=self.candidate,
            role_title='Python Backend Engineer',
            candidate_confirmed=True
        )

    # ── 1. Role Provider Tests ──

    def test_get_eligible_roles(self):
        roles = get_eligible_roles(limit=10)
        self.assertTrue(len(roles) > 0)
        role_names = [r['role'] for r in roles]
        self.assertIn('Python Backend Engineer', role_names)

    def test_normalize_role_title(self):
        self.assertEqual(normalize_role_title("  Senior   Python Developer  "), "Senior Python Developer")
        self.assertEqual(normalize_role_title("11. Oracle HCM Developer"), "Oracle HCM Developer")
        self.assertEqual(normalize_role_title("8. Cloud Architect"), "Cloud Architect")
        self.assertEqual(normalize_role_title("- Data Engineer"), "Data Engineer")

    # ── 2. Persistence & Duplicate Detection Tests ──

    def test_upsert_job_and_duplicate_detection(self):
        execution = ScraperExecution.objects.create(
            trigger_type='manual',
            status='running',
            total_roles=1
        )

        job1 = NormalizedJob(
            jobId='linkedin_test_001',
            contentHash='hash_sample_abc123',
            title='Senior Backend Engineer',
            companyName='Acme Corp',
            companyNameNorm='acme corp',
            jobUrl='https://linkedin.com/jobs/view/12345',
            jobDescription='Exciting backend role using Python and Django.',
            locationRaw='Austin, TX',
            city='Austin',
            state='Texas',
            stateCode='TX',
            isRemote=False,
            isHybrid=True,
            salaryMin=120000,
            salaryMax=150000,
            salaryPeriod='yearly',
            salaryPresent=True,
            employmentType='full-time',
            source='linkedin',
            postingDate=datetime.now(dt_timezone.utc),
        )

        # Insert first job
        outcome1 = upsert_scraped_job(job1, target_role='Backend Engineer', execution=execution)
        self.assertEqual(outcome1, 'inserted')
        self.assertEqual(DiscoveredJob.objects.count(), 1)

        db_job1 = DiscoveredJob.objects.get(job_id='linkedin_test_001')
        self.assertEqual(db_job1.title, 'Senior Backend Engineer')
        self.assertEqual(db_job1.company_name, 'Acme Corp')
        self.assertEqual(db_job1.review_status, 'PENDING_REVIEW')
        self.assertFalse(db_job1.is_duplicate)

        # Update the same job (same job_id)
        job1.salaryMax = 160000
        outcome_update = upsert_scraped_job(job1, target_role='Backend Engineer', execution=execution)
        self.assertEqual(outcome_update, 'updated')
        db_job1.refresh_from_db()
        self.assertEqual(float(db_job1.salary_max), 160000.0)

        # Insert cross-portal duplicate with identical contentHash but different jobId (e.g. from Indeed)
        job2 = NormalizedJob(
            jobId='indeed_test_002',
            contentHash='hash_sample_abc123',  # Identical content hash
            title='Senior Backend Engineer',
            companyName='Acme Corp',
            companyNameNorm='acme corp',
            jobUrl='https://indeed.com/viewjob?jk=67890',
            jobDescription='Exciting backend role using Python and Django.',
            locationRaw='Austin, TX',
            city='Austin',
            state='Texas',
            stateCode='TX',
            isRemote=False,
            isHybrid=True,
            salaryMin=120000,
            salaryMax=160000,
            salaryPeriod='yearly',
            salaryPresent=True,
            employmentType='full-time',
            source='indeed',
            postingDate=datetime.now(dt_timezone.utc),
        )

        outcome2 = upsert_scraped_job(job2, target_role='Backend Engineer', execution=execution)
        self.assertEqual(outcome2, 'duplicate')

        db_job2 = DiscoveredJob.objects.get(job_id='indeed_test_002')
        self.assertTrue(db_job2.is_duplicate)
        self.assertEqual(db_job2.canonical_job, db_job1)
        self.assertEqual(db_job2.review_status, 'ALREADY_EXISTS')

    # ── 3. Scheduler & Duplicate Prevention Tests ──

    def test_duplicate_scheduler_prevention(self):
        # Create an already running execution
        active = ScraperExecution.objects.create(
            trigger_type='scheduled',
            status='running',
            started_at=timezone.now(),
            total_roles=1
        )

        # Attempt to run scheduler again
        skipped = run_scheduled_job_discovery(force=False)
        self.assertEqual(skipped.id, active.id)

    # ── 4. Scraper API Endpoints Tests ──

    def test_scraper_roles_api(self):
        self.client.force_authenticate(user=self.recruiter_user)
        res = self.client.get('/api/admin/job-scraper/roles/')
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertIn('results', res.data)

    @patch('job_discovery.views.trigger_async_scrape')
    def test_trigger_scraper_run_api(self, mock_trigger):
        self.client.force_authenticate(user=self.admin_user)
        payload = {
            'roles': [
                {'role': 'Python Developer', 'limit': 15},
                {'role': 'DevOps Engineer', 'limit': 10}
            ],
            'sources': ['linkedin', 'dice']
        }
        res = self.client.post('/api/admin/job-scraper/run/', payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_202_ACCEPTED)
        self.assertIn('execution_id', res.data)
        self.assertEqual(res.data['roles_count'], 2)
        mock_trigger.assert_called_once()

    def test_scraper_executions_list_and_detail(self):
        exec1 = ScraperExecution.objects.create(
            trigger_type='manual',
            triggered_by=self.admin_user,
            status='completed',
            total_jobs_found=25,
            total_inserted=20,
            total_duplicates=5
        )

        self.client.force_authenticate(user=self.recruiter_user)
        res = self.client.get('/api/admin/job-scraper/executions/')
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data['count'], 1)

        detail_res = self.client.get(f'/api/admin/job-scraper/executions/{exec1.id}/')
        self.assertEqual(detail_res.status_code, status.HTTP_200_OK)
        self.assertEqual(detail_res.data['total_jobs_found'], 25)

    def test_roles_breakdown_target_role_isolation(self):
        """Verifies that generic roles (e.g. Data Engineer) do not lump jobs from specialized roles (e.g. Senior Data Engineer)."""
        exec_role = ScraperExecution.objects.create(
            trigger_type='manual',
            triggered_by=self.admin_user,
            status='completed',
            config={
                'roles': [
                    {'role': 'Data Engineer', 'limit': 20},
                    {'role': 'Senior Data Engineer', 'limit': 20},
                ],
                'roles_breakdown': [
                    {'role': 'Data Engineer', 'target': 20, 'found': 20, 'inserted': 20, 'duplicates': 0, 'updated': 0},
                    {'role': 'Senior Data Engineer', 'target': 20, 'found': 20, 'inserted': 20, 'duplicates': 0, 'updated': 0},
                ]
            },
            total_jobs_found=40,
            total_inserted=40,
            total_duplicates=0,
            total_roles=2
        )

        # Create 20 jobs for Data Engineer
        for i in range(20):
            DiscoveredJob.objects.create(
                job_id=f'de_job_{i}',
                content_hash=f'de_hash_{i}',
                title='Data Engineer',
                company_name='Company DE',
                target_role='Data Engineer',
                source_portal='linkedin',
                execution=exec_role,
                is_duplicate=False
            )

        # Create 20 jobs for Senior Data Engineer (whose title contains 'Data Engineer')
        for i in range(20):
            DiscoveredJob.objects.create(
                job_id=f'sr_de_job_{i}',
                content_hash=f'sr_de_hash_{i}',
                title='Senior Data Engineer',
                company_name='Company SrDE',
                target_role='Senior Data Engineer',
                source_portal='indeed',
                execution=exec_role,
                is_duplicate=False
            )

        self.client.force_authenticate(user=self.admin_user)
        res = self.client.get(f'/api/admin/job-scraper/executions/{exec_role.id}/roles/')
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(res.data), 2)

        de_stat = next(r for r in res.data if r['role'] == 'Data Engineer')
        sr_de_stat = next(r for r in res.data if r['role'] == 'Senior Data Engineer')

        # Both must report exactly 20 requested, 20 unique, 20 collected
        self.assertEqual(de_stat['requested'], 20)
        self.assertEqual(de_stat['unique'], 20)
        self.assertEqual(de_stat['collected'], 20)

        self.assertEqual(sr_de_stat['requested'], 20)
        self.assertEqual(sr_de_stat['unique'], 20)
        self.assertEqual(sr_de_stat['collected'], 20)

    # ── 5. Job Discovery Endpoints Tests ──

    def test_job_discovery_statistics(self):
        DiscoveredJob.objects.create(
            job_id='job_stat_1',
            content_hash='h1',
            title='Software Engineer',
            company_name='TestCorp',
            target_role='Software Engineer',
            source_portal='linkedin',
            review_status='PENDING_REVIEW'
        )
        DiscoveredJob.objects.create(
            job_id='job_stat_2',
            content_hash='h2',
            title='Cloud Architect',
            company_name='TestCorp',
            target_role='Cloud Architect',
            source_portal='dice',
            review_status='APPROVED'
        )

        self.client.force_authenticate(user=self.recruiter_user)
        res = self.client.get('/api/admin/job-discovery/statistics/')
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data['total_scraped'], 2)
        self.assertEqual(res.data['pending_review'], 1)
        self.assertEqual(res.data['approved'], 1)

    def test_list_and_filter_discovered_jobs(self):
        DiscoveredJob.objects.create(
            job_id='filter_job_1',
            content_hash='h_f1',
            title='Python Full Stack Developer',
            company_name='Alpha Tech',
            target_role='Python Developer',
            source_portal='linkedin',
            city='Austin',
            state='Texas',
            is_remote=True,
            review_status='PENDING_REVIEW'
        )
        DiscoveredJob.objects.create(
            job_id='filter_job_2',
            content_hash='h_f2',
            title='Java Developer',
            company_name='Beta Solutions',
            target_role='Java Developer',
            source_portal='dice',
            city='Dallas',
            state='Texas',
            is_remote=False,
            review_status='APPROVED'
        )

        self.client.force_authenticate(user=self.recruiter_user)

        # Test search
        res = self.client.get('/api/admin/job-discovery/jobs/?search=Alpha')
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data['count'], 1)
        self.assertEqual(res.data['results'][0]['company_name'], 'Alpha Tech')

        # Test status filter
        res_status = self.client.get('/api/admin/job-discovery/jobs/?review_status=APPROVED')
        self.assertEqual(res_status.data['count'], 1)
        self.assertEqual(res_status.data['results'][0]['title'], 'Java Developer')

        # Test remote filter
        res_remote = self.client.get('/api/admin/job-discovery/jobs/?is_remote=true')
        self.assertEqual(res_remote.data['count'], 1)
        self.assertEqual(res_remote.data['results'][0]['is_remote'], True)

    def test_review_discovered_job(self):
        job = DiscoveredJob.objects.create(
            job_id='review_job_1',
            content_hash='h_rev_1',
            title='Data Scientist',
            company_name='AI Labs',
            target_role='Data Scientist',
            source_portal='linkedin',
            review_status='PENDING_REVIEW'
        )

        self.client.force_authenticate(user=self.recruiter_user)
        payload = {
            'review_status': 'APPROVED',
            'review_notes': 'Verified alignment with candidate skills.'
        }
        res = self.client.patch(f'/api/admin/job-discovery/jobs/{job.id}/review/', payload, format='json')
        self.assertEqual(res.status_code, status.HTTP_200_OK)

        job.refresh_from_db()
        self.assertEqual(job.review_status, 'APPROVED')
        self.assertEqual(job.reviewed_by, self.recruiter_user)
        self.assertIsNotNone(job.reviewed_at)
        self.assertEqual(job.review_notes, 'Verified alignment with candidate skills.')

    # ── 6. Requirement D: Future Integration Bridge Test ──

    def test_approve_and_promote_to_job_management(self):
        job = DiscoveredJob.objects.create(
            job_id='promote_job_1',
            content_hash='h_prom_1',
            title='Lead ML Engineer',
            company_name='Innovate AI',
            target_role='Machine Learning',
            source_portal='dice',
            city='San Francisco',
            state='California',
            job_url='https://dice.com/job/ml123',
            job_description='Machine Learning lead role.',
            review_status='PENDING_REVIEW'
        )

        self.client.force_authenticate(user=self.admin_user)
        payload = {
            'candidate_id': str(self.candidate.id),
            'create_job_opening': True,
            'notes': 'Promoting to candidate application and internal opening.'
        }
        res = self.client.post(
            f'/api/admin/job-discovery/jobs/{job.id}/approve-for-job-management/',
            payload,
            format='json'
        )
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)

        # Verify DiscoveredJob status updated
        job.refresh_from_db()
        self.assertEqual(job.review_status, 'APPROVED')

        # Verify JobLinkEntry was created for candidate
        link_entry = JobLinkEntry.objects.filter(candidate=self.candidate).first()
        self.assertIsNotNone(link_entry)
        self.assertEqual(link_entry.company_name, 'Innovate AI')
        self.assertEqual(link_entry.role_title, 'Lead ML Engineer')

        # Verify internal JobOpening was created
        opening = JobOpening.objects.filter(company='Innovate AI').first()
        self.assertIsNotNone(opening)
        self.assertEqual(opening.title, 'Lead ML Engineer')

    # ── 7. Visa Intelligence & Company Database Tests ──

    def test_company_visa_listing_and_detail(self):
        comp = CompanyVisaHistory.objects.create(
            company_name='Alphabet Inc',
            company_name_norm='alphabet',
            h1b_total_filings=5000,
            h1b_approvals=4900,
            h1b_denials=100,
            h1b_approval_rate=98.0,
            h1b_avg_salary=165000,
            h1b_last_filing_year=2024,
            perm_total_filings=300,
            green_card_sponsor=True,
            everify_enrolled=True,
            visa_friendly_score=95,
            visa_grade='A',
        )
        CompanyAlias.objects.create(
            alias_norm='google',
            target_norm='alphabet',
            notes='Search giant'
        )

        self.client.force_authenticate(user=self.admin_user)

        # Test listing companies
        res = self.client.get('/api/admin/job-scraper/companies/?search=alpha')
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data['count'], 1)
        self.assertEqual(res.data['results'][0]['company_name'], 'Alphabet Inc')
        self.assertIn('google', res.data['results'][0]['aliases'])

        # Test company visa detail
        res_detail = self.client.get(f'/api/admin/job-scraper/companies/{comp.id}/visa-details/')
        self.assertEqual(res_detail.status_code, status.HTTP_200_OK)
        self.assertEqual(res_detail.data['visa_grade'], 'A')
        self.assertIn('score_factors', res_detail.data)

    def test_global_job_discovery_visa_filtering(self):
        # Create jobs with different visa grades and scores
        DiscoveredJob.objects.create(
            job_id='visa_job_a',
            content_hash='vh_a',
            title='Staff Software Engineer',
            company_name='Google LLC',
            target_role='Software Engineer',
            source_portal='linkedin',
            visa_matched=True,
            h1b_sponsor=True,
            h1b_approvals=2000,
            visa_grade='A',
            visa_friendly_score=92,
        )
        DiscoveredJob.objects.create(
            job_id='visa_job_c',
            content_hash='vh_c',
            title='Junior Web Developer',
            company_name='Small Startup',
            target_role='Web Developer',
            source_portal='indeed',
            visa_matched=True,
            h1b_sponsor=False,
            h1b_approvals=0,
            visa_grade='C',
            visa_friendly_score=45,
        )

        self.client.force_authenticate(user=self.admin_user)

        # Filter by grade A
        res_grade = self.client.get('/api/admin/job-discovery/jobs/?visa_grade=A')
        self.assertEqual(res_grade.status_code, status.HTTP_200_OK)
        self.assertEqual(res_grade.data['count'], 1)
        self.assertEqual(res_grade.data['results'][0]['job_id'], 'visa_job_a')

        # Filter by min_score 80
        res_score = self.client.get('/api/admin/job-discovery/jobs/?min_score=80')
        self.assertEqual(res_score.status_code, status.HTTP_200_OK)
        self.assertEqual(res_score.data['count'], 1)

        # Filter by h1b_only
        res_h1b = self.client.get('/api/admin/job-discovery/jobs/?h1b_only=true')
        self.assertEqual(res_h1b.status_code, status.HTTP_200_OK)
        self.assertEqual(res_h1b.data['count'], 1)

    # ── 8. Recruiter Personalized Job Discovery Tests ──

    def test_recruiter_personalized_job_discovery_isolation(self):
        # Setup: Recruiter 1 has Candidate 1 with role 'Python Backend Engineer'
        RecruiterAssignment.objects.create(
            recruiter=self.recruiter_user,
            candidate=self.candidate,
            is_active=True
        )

        # Setup: Recruiter 2 has Candidate 2 with role 'DevOps Engineer'
        recruiter_2 = User.objects.create_user(
            email='recruiter2@hyrind.com',
            password='TestPassword123!',
            role='recruiter',
            approval_status='approved'
        )
        cand_user_2 = User.objects.create_user(
            email='candidate2@hyrind.com',
            password='TestPassword123!',
            role='candidate',
            approval_status='approved'
        )
        cand_2 = Candidate.objects.create(user=cand_user_2, status='active_marketing')
        RoleSuggestion.objects.create(
            candidate=cand_2,
            role_title='DevOps Engineer',
            candidate_confirmed=True
        )
        RecruiterAssignment.objects.create(
            recruiter=recruiter_2,
            candidate=cand_2,
            is_active=True
        )

        # Create two jobs: one Python, one DevOps
        python_job = DiscoveredJob.objects.create(
            job_id='py_job_1',
            content_hash='ch_py_1',
            title='Senior Python Backend Engineer',
            company_name='TechCorp',
            target_role='Python Backend Engineer',
            source_portal='dice',
            visa_grade='A',
            visa_friendly_score=88,
        )
        devops_job = DiscoveredJob.objects.create(
            job_id='devops_job_1',
            content_hash='ch_dev_1',
            title='Lead Cloud DevOps Engineer',
            company_name='CloudCorp',
            target_role='DevOps Engineer',
            source_portal='linkedin',
            visa_grade='B',
            visa_friendly_score=75,
        )

        # Test Recruiter 1: should ONLY see python_job, NOT devops_job
        self.client.force_authenticate(user=self.recruiter_user)
        res_rec1 = self.client.get('/api/recruiter/job-discovery/jobs/')
        self.assertEqual(res_rec1.status_code, status.HTTP_200_OK)
        self.assertEqual(res_rec1.data['count'], 1)
        self.assertEqual(res_rec1.data['results'][0]['job_id'], 'py_job_1')

        # Check candidate matching context badge
        match_info = res_rec1.data['results'][0]['matching_candidates']
        self.assertEqual(len(match_info), 1)
        self.assertEqual(match_info[0]['id'], str(self.candidate.id))

        # Recruiter 1 detail access to devops_job should be 403 Forbidden
        res_rec1_forbidden = self.client.get(f'/api/recruiter/job-discovery/jobs/{devops_job.id}/')
        self.assertEqual(res_rec1_forbidden.status_code, status.HTTP_403_FORBIDDEN)

        # Recruiter 1 detail access to python_job should succeed
        res_rec1_py_detail = self.client.get(f'/api/recruiter/job-discovery/jobs/{python_job.id}/')
        self.assertEqual(res_rec1_py_detail.status_code, status.HTTP_200_OK)
        self.assertEqual(res_rec1_py_detail.data['id'], str(python_job.id))

        # Test Recruiter 2: should ONLY see devops_job
        self.client.force_authenticate(user=recruiter_2)
        res_rec2 = self.client.get('/api/recruiter/job-discovery/jobs/')
        self.assertEqual(res_rec2.status_code, status.HTTP_200_OK)
        self.assertEqual(res_rec2.data['count'], 1)
        self.assertEqual(res_rec2.data['results'][0]['job_id'], 'devops_job_1')

        # Test Recruiter statistics endpoint
        stats_res = self.client.get('/api/recruiter/job-discovery/statistics/')
        self.assertEqual(stats_res.status_code, status.HTTP_200_OK)
        self.assertEqual(stats_res.data['total_matching_jobs'], 1)
        self.assertEqual(stats_res.data['assigned_candidates_count'], 1)

        # Test Recruiter filters endpoint
        filters_res = self.client.get('/api/recruiter/job-discovery/filters/')
        self.assertEqual(filters_res.status_code, status.HTTP_200_OK)
        self.assertIn('DevOps Engineer', filters_res.data['roles'])

    # ── 7. Visa Scoring, Intelligence & Matching Tests ──

    def test_visa_scoring_formula(self):
        from job_discovery.visa.scoring import compute_visa_score

        # Grade A: 100% approval, high volume (40) + rate (25) + recent (15) + PERM (10) + E-Verify (10) = 100
        res_a = compute_visa_score(
            h1b_filings=5000,
            approvals=5000,
            denials=0,
            perm_filings=500,
            everify=True,
            year=datetime.now().year,
        )
        self.assertEqual(res_a['score'], 100)
        self.assertEqual(res_a['grade'], 'A')
        self.assertEqual(res_a['approval_rate'], 100.0)

        # Grade B: 100 filings, 95% approval, recent, no PERM, no E-Verify = 40 + 24 + 15 = 79
        res_b = compute_visa_score(
            h1b_filings=100,
            approvals=95,
            denials=5,
            perm_filings=0,
            everify=False,
            year=datetime.now().year,
        )
        self.assertEqual(res_b['score'], 79)
        self.assertEqual(res_b['grade'], 'B')

        # Grade D: low volume, low rate
        res_d = compute_visa_score(
            h1b_filings=20,
            approvals=10,
            denials=10,
            year=datetime.now().year - 4,
        )
        self.assertEqual(res_d['grade'], 'D')

    def test_visa_matcher_multi_pass(self):
        from job_discovery.matcher.match_jobs_to_visa import match_jobs_to_visa
        from job_discovery.matcher.normalize_company import normalize_company

        # Setup CompanyVisaHistory
        c_apple = CompanyVisaHistory.objects.create(
            company_name='Apple Inc.',
            company_name_norm=normalize_company('Apple Inc.'),
            h1b_total_filings=3500,
            h1b_approvals=3450,
            h1b_denials=50,
            h1b_approval_rate=98.57,
            visa_friendly_score=100,
            visa_grade='A',
            green_card_sponsor=True,
            everify_enrolled=True,
        )
        c_capital_one = CompanyVisaHistory.objects.create(
            company_name='Capital One Services LLC',
            company_name_norm='capitaloneservices',
            h1b_total_filings=1200,
            h1b_approvals=1180,
            visa_friendly_score=95,
            visa_grade='A',
        )

        # Setup Alias
        CompanyAlias.objects.create(
            alias_norm='capitalonebrand',
            target_norm='capitaloneservices',
            notes='test alias',
        )

        # Create jobs to match
        job_exact = DiscoveredJob.objects.create(
            job_id='visa_test_exact',
            content_hash='vh_exact',
            title='iOS Software Engineer',
            company_name='Apple Inc.',
            company_name_norm='apple',
        )
        job_alias = DiscoveredJob.objects.create(
            job_id='visa_test_alias',
            content_hash='vh_alias',
            title='Data Engineer',
            company_name='Capital One Brand',
            company_name_norm='capitalonebrand',
        )

        count = match_jobs_to_visa(rematch_all=True)
        self.assertGreaterEqual(count, 2)

        job_exact.refresh_from_db()
        self.assertTrue(job_exact.visa_matched)
        self.assertEqual(job_exact.visa_grade, 'A')
        self.assertEqual(job_exact.visa_friendly_score, 100)
        self.assertEqual(job_exact.company_match_confidence, 'exact')

        job_alias.refresh_from_db()
        self.assertTrue(job_alias.visa_matched)
        self.assertEqual(job_alias.company_match_confidence, 'alias')

    def test_company_search_endpoint(self):
        CompanyVisaHistory.objects.create(
            company_name='Google LLC',
            company_name_norm='google',
            h1b_total_filings=5000,
            h1b_approvals=4900,
            visa_friendly_score=100,
            visa_grade='A',
        )
        self.client.force_authenticate(user=self.admin_user)
        res = self.client.get('/api/admin/job-scraper/companies/?q=Google')
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertTrue(len(res.data['results']) > 0)
        self.assertEqual(res.data['results'][0]['company_name'], 'Google LLC')

    def test_management_commands_execution(self):
        from django.core.management import call_command
        from io import StringIO

        CompanyVisaHistory.objects.create(
            company_name='Apple Inc.',
            company_name_norm='apple',
            h1b_total_filings=3000,
            h1b_approvals=2950,
            visa_grade='A',
        )

        out = StringIO()
        call_command('run_match', '--rematch-all', stdout=out)
        self.assertIn('Successfully matched and enriched', out.getvalue())

        out_alias = StringIO()
        call_command('add_alias', 'Kforce Staffing', 'Apple Inc.', 'test note', stdout=out_alias)
        self.assertIn('alias:', out_alias.getvalue())

    def test_experience_detector_service(self):
        from job_discovery.services.experience_detector import (
            detect_experience_level,
            detect_job_experience,
            TIER_INTERN,
            TIER_0_TO_2,
            TIER_2_TO_5,
            TIER_5_PLUS,
            TIER_10_PLUS,
            TIER_SENIOR,
            TIER_LEAD_STAFF,
        )

        # 1. Exact experience detection & ranges
        self.assertEqual(
            detect_experience_level("Requires 3-5 years of professional software development experience."),
            "3–5 Years"
        )
        self.assertEqual(
            detect_experience_level("Looking for someone with 0 to 2 years of experience."),
            TIER_0_TO_2
        )
        self.assertEqual(
            detect_experience_level("Must have 5+ years of experience in backend development."),
            TIER_5_PLUS
        )
        # Verify 10+ returns exact experience '10+ Years' and NOT 'Lead / Staff'
        self.assertEqual(
            detect_experience_level("Minimum 10+ years of overall software engineering experience."),
            TIER_10_PLUS
        )
        self.assertNotEqual(
            detect_experience_level("Minimum 10+ years of overall software engineering experience."),
            TIER_LEAD_STAFF
        )
        self.assertEqual(
            detect_experience_level("Bachelor's degree and five (5)+ years of related experience is required."),
            TIER_5_PLUS
        )
        self.assertEqual(
            detect_experience_level("Bachelor's degree with at least two years of relevant experience."),
            "2+ Years"
        )

        # 2. Seniority & Title inference when no numeric years in description
        self.assertEqual(
            detect_experience_level("Build great products.", title="Senior Software Engineer"),
            TIER_SENIOR
        )
        self.assertEqual(
            detect_experience_level("Architecture and team direction.", title="Principal Cloud Architect"),
            TIER_LEAD_STAFF
        )
        self.assertEqual(
            detect_experience_level("Support engineering team.", title="Junior Frontend Developer"),
            TIER_0_TO_2
        )
        self.assertEqual(
            detect_experience_level("Summer program.", title="Software Engineering Intern"),
            TIER_INTERN
        )

        # 3. Disqualifiers (company history, 401k vesting, per year salary)
        comp_hist_text = "PayPal has been revolutionizing commerce globally for more than 25 years. No specific exp listed."
        self.assertIsNone(detect_experience_level(comp_hist_text, title="Software Engineer"))

        # 4. Detailed metadata
        res = detect_job_experience("Requires 3+ years of experience in Python.", title="Software Engineer")
        self.assertIsNotNone(res)
        self.assertEqual(res['level'], "3+ Years")
        self.assertEqual(res['min_years'], 3.0)
        self.assertEqual(res['confidence'], 'high')

        # 5. Exact 10+ experience with lead title: must return '10+ Years' instead of 'Lead / Staff'
        res_lead_10 = detect_job_experience(
            "Must have 10+ years of hands-on software development experience.",
            title="Lead Software Engineer"
        )
        self.assertIsNotNone(res_lead_10)
        self.assertEqual(res_lead_10['level'], "10+ Years")
        self.assertEqual(res_lead_10['min_years'], 10)
        self.assertNotEqual(res_lead_10['level'], TIER_LEAD_STAFF)

        # 6. Decimal experience parsing (2.5, 3.5 years)
        res_dec = detect_job_experience("Requires 2.5+ years of experience in React.", title="Frontend Developer")
        self.assertIsNotNone(res_dec)
        self.assertEqual(res_dec['level'], "2.5+ Years")
        self.assertEqual(res_dec['min_years'], 2.5)

        # 7. Serializer cleanly outputs integer for 10.0 and decimal for 2.5
        from job_discovery.serializers import DiscoveredJobListSerializer
        job_10 = DiscoveredJob.objects.create(
            job_id='test_exp_num_10',
            content_hash='test_exp_num_hash_10',
            title='Senior Backend Engineer',
            company_name='TestCorp',
            experience_level='10+ Years',
            experience_min_years=10.0,
            experience_max_years=None,
            source_portal='indeed'
        )
        job_25 = DiscoveredJob.objects.create(
            job_id='test_exp_num_25',
            content_hash='test_exp_num_hash_25',
            title='Frontend Engineer',
            company_name='TestCorp',
            experience_level='2.5–5 Years',
            experience_min_years=2.5,
            experience_max_years=5.0,
            source_portal='indeed'
        )
        ser_10 = DiscoveredJobListSerializer(job_10).data
        ser_25 = DiscoveredJobListSerializer(job_25).data
        self.assertEqual(ser_10['experience_min_years'], 10)
        self.assertIsNone(ser_10['experience_max_years'])
        self.assertEqual(ser_25['experience_min_years'], 2.5)
        self.assertEqual(ser_25['experience_max_years'], 5)

    def test_classify_job_experience_management_command(self):
        from django.core.management import call_command
        from io import StringIO

        job = DiscoveredJob.objects.create(
            job_id='test_exp_job_1',
            content_hash='test_exp_hash_1',
            title='Software Developer II',
            company_name='TestCorp',
            target_role='Software Developer',
            job_description='Candidate must have 3+ years of experience in full-stack development.',
            source_portal='indeed',
        )

        out = StringIO()
        call_command('classify_job_experience', '--force', stdout=out)
        self.assertIn('Successfully evaluated', out.getvalue())

        job.refresh_from_db()
        self.assertEqual(job.experience_level, '3+ Years')


class BugfixRegressionTests(TestCase):
    """Regression tests for Recruiter scoping/403 fix, direct URL priority, seniority floor, and truncation safety."""

    def setUp(self):
        self.client = APIClient()
        self.recruiter = User.objects.create_user(
            email='recruiter_bugfix@hyrind.com',
            password='password123',
            role='recruiter',
            approval_status='approved',
        )
        self.cand_user = User.objects.create_user(
            email='cand_bugfix@hyrind.com',
            password='password123',
            role='candidate',
            approval_status='approved',
        )
        self.candidate = Candidate.objects.create(
            user=self.cand_user,
            status='active_marketing',
            desired_years_of_experience=3,
        )
        RecruiterAssignment.objects.create(
            candidate=self.candidate,
            recruiter=self.recruiter,
            role_type='primary',
            is_active=True,
        )
        # Numbered Oracle HCM role + Workday role
        RoleSuggestion.objects.create(
            candidate=self.candidate,
            role_title='8. Oracle Hcm Reporting And Extracts Developer',
            candidate_confirmed=True,
        )
        RoleSuggestion.objects.create(
            candidate=self.candidate,
            role_title='Workday Integration Consultant',
            candidate_confirmed=True,
        )

    def test_explicit_recruiter_job_assignment_bypasses_403_and_assigns_candidate(self):
        from job_discovery.models import RecruiterJobAssignment

        assigned_job = DiscoveredJob.objects.create(
            job_id='wd_assigned_1',
            content_hash='wd_assigned_hash_1',
            title='Workday Functional Analyst',
            company_name='Acme Cloud',
            target_role='workday',
            experience_level='2–5 Years',
            experience_min_years=2,
            source_portal='linkedin',
            job_url='https://careers.acmecloud.com/jobs/123',
            direct_apply_url='https://careers.acmecloud.com/jobs/123',
            is_direct_apply=True,
        )
        RecruiterJobAssignment.objects.create(
            job=assigned_job,
            recruiter=self.recruiter,
        )
        unrelated_job = DiscoveredJob.objects.create(
            job_id='unrelated_1',
            content_hash='unrelated_hash_1',
            title='Registered ICU Nurse',
            company_name='Hospital',
            target_role='Registered Nurse',
            source_portal='indeed',
        )

        self.client.force_authenticate(user=self.recruiter)

        # Detail endpoint should return 200 (was 403 before)
        res_ok = self.client.get(f'/api/recruiter/job-discovery/jobs/{assigned_job.id}/')
        self.assertEqual(res_ok.status_code, status.HTTP_200_OK)
        self.assertTrue(len(res_ok.data['matching_candidates']) >= 1)
        self.assertEqual(res_ok.data['matching_candidates'][0]['id'], str(self.candidate.id))

        # Unrelated job must still be 403
        res_forbidden = self.client.get(f'/api/recruiter/job-discovery/jobs/{unrelated_job.id}/')
        self.assertEqual(res_forbidden.status_code, status.HTTP_403_FORBIDDEN)

        # Listing should match the Workday candidate instead of "Unassigned"
        res_list = self.client.get('/api/recruiter/job-discovery/jobs/')
        self.assertEqual(res_list.status_code, status.HTTP_200_OK)
        ids = [str(r['id']) for r in res_list.data['results']]
        self.assertIn(str(assigned_job.id), ids)
        matched_row = next(r for r in res_list.data['results'] if str(r['id']) == str(assigned_job.id))
        self.assertIsNotNone(matched_row['candidate'])

    def test_experience_floor_and_over_senior_filtering(self):
        from job_discovery.services.experience_detector import detect_job_experience

        # Principal job mentioning "3+ years" must get 8+ years floor
        det = detect_job_experience(
            'Looking for 3+ years of Workday experience.',
            title='Principal Workday Developer',
        )
        self.assertIsNotNone(det)
        self.assertGreaterEqual(det['min_years'], 8)

        junior_ok_job = DiscoveredJob.objects.create(
            job_id='oracle_mid_1',
            content_hash='oracle_mid_hash_1',
            title='Oracle Fusion HCM Specialist',
            company_name='MidCorp',
            target_role='Oracle HCM',
            experience_level='2–5 Years',
            experience_min_years=2,
            source_portal='indeed',
        )
        principal_job = DiscoveredJob.objects.create(
            job_id='oracle_prin_1',
            content_hash='oracle_prin_hash_1',
            title='Principal Workday Developer',
            company_name='BigCorp',
            target_role='workday',
            experience_level='8+ Years',
            experience_min_years=8,
            source_portal='linkedin',
        )

        self.client.force_authenticate(user=self.recruiter)

        # Default strict mode hides Principal Workday Developer for 3-yr candidate, shows mid-level Oracle HCM
        res_strict = self.client.get('/api/recruiter/job-discovery/jobs/')
        self.assertEqual(res_strict.status_code, status.HTTP_200_OK)
        strict_ids = [str(r['id']) for r in res_strict.data['results']]
        self.assertIn(str(junior_ok_job.id), strict_ids)
        self.assertNotIn(str(principal_job.id), strict_ids)

        # Relaxed experience_match=all reveals Principal job
        res_all = self.client.get('/api/recruiter/job-discovery/jobs/?experience_match=all')
        self.assertEqual(res_all.status_code, status.HTTP_200_OK)
        all_ids = [str(r['id']) for r in res_all.data['results']]
        self.assertIn(str(principal_job.id), all_ids)

    def test_direct_url_priority_and_truncation_safety(self):
        from job_discovery.scraper.parser_utils import resolve_application_urls
        from job_discovery.scraper.job_parser import NormalizedJob
        from job_discovery.services.scraper_engine import upsert_scraped_job
        from job_discovery.models import ScraperExecution

        # Portal Easy Apply without external link
        res1 = resolve_application_urls(
            'https://www.linkedin.com/jobs/view/999',
            easy_apply=True,
        )
        self.assertFalse(res1['is_direct_apply'])
        self.assertTrue(res1['is_easy_apply'])
        self.assertEqual(res1['job_url'], 'https://www.linkedin.com/jobs/view/999')

        # External company ATS URL overrides portal URL
        res2 = resolve_application_urls(
            'https://www.indeed.com/viewjob?jk=abc',
            direct_url='https://boards.greenhouse.io/acme/jobs/555',
            easy_apply=True,
        )
        self.assertTrue(res2['is_direct_apply'])
        self.assertEqual(res2['job_url'], 'https://boards.greenhouse.io/acme/jobs/555')
        self.assertEqual(res2['portal_url'], 'https://www.indeed.com/viewjob?jk=abc')

        # Over-long title >300 chars and company >255 chars must truncate safely without DataError
        exec_obj = ScraperExecution.objects.create(status='running', trigger_type='manual')
        long_job = NormalizedJob(
            jobId='long_999',
            contentHash='long_hash_999',
            title='Senior Workday ' * 30,  # >400 chars
            companyName='Very Long Company Name ' * 20,  # >400 chars
            companyNameNorm='verylongcompany',
            jobUrl='https://boards.greenhouse.io/acme/jobs/555',
            jobDescription='Workday implementation role',
            locationRaw='Remote, US',
            city=None,
            state=None,
            stateCode=None,
            isRemote=True,
            isHybrid=False,
            salaryMin=None,
            salaryMax=None,
            salaryPeriod=None,
            salaryPresent=False,
            employmentType='full-time',
            source='linkedin',
            postingDate=None,
            portalUrl='https://www.linkedin.com/jobs/view/long_999',
            directApplyUrl='https://boards.greenhouse.io/acme/jobs/555',
            isDirectApply=True,
            isEasyApply=False,
        )
        outcome = upsert_scraped_job(long_job, target_role='Workday Developer', execution=exec_obj)
        self.assertEqual(outcome, 'inserted')
        saved = DiscoveredJob.objects.get(job_id='long_999')
        self.assertLessEqual(len(saved.title), 300)
        self.assertTrue(saved.is_direct_apply)
        self.assertEqual(saved.direct_apply_url, 'https://boards.greenhouse.io/acme/jobs/555')

    def test_manager_floor_query_clustering_and_portal_url_applied_exclusion(self):
        from job_discovery.services.experience_detector import detect_job_experience
        from job_discovery.scraper.parser_utils import build_actor_search_term
        from recruiters.models import JobLinkEntry, DailySubmissionLog
        from django.utils import timezone

        # 1. Manager title floor (>= 6 yrs with understated JD AND when inferred from title)
        det_mgr = detect_job_experience('Requires 2+ years of Workday experience.', title='Workday Manager')
        self.assertIsNotNone(det_mgr)
        self.assertGreaterEqual(det_mgr['min_years'], 6)
        det_mgr_title = detect_job_experience('Join our collaborative Workday delivery practice.', title='Workday Manager')
        self.assertIsNotNone(det_mgr_title)
        self.assertGreaterEqual(det_mgr_title['min_years'], 6)

        # 2. Oracle/Workday role query clustering shares normalized key across variants
        self.assertEqual(
            build_actor_search_term('8. Oracle HCM Techno-Functional Consultant'),
            build_actor_search_term('Oracle HCM Functional Analyst'),
        )

        # 3. Applied JobLinkEntry saved with portal wrapper still excludes upgraded direct-URL DiscoveredJob
        portal_link = 'https://www.indeed.com/viewjob?jk=already_applied_1'
        direct_link = 'https://boards.greenhouse.io/acme/jobs/already_applied_1'
        job = DiscoveredJob.objects.create(
            job_id='applied_portal_check_1',
            content_hash='applied_portal_hash_1',
            title='Workday Integration Specialist',
            company_name='Acme',
            target_role='Workday Integration Consultant',
            job_url=direct_link,
            direct_apply_url=direct_link,
            portal_url=portal_link,
            is_direct_apply=True,
            experience_level='2–5 Years',
            experience_min_years=2,
            source_portal='indeed',
        )
        log = DailySubmissionLog.objects.create(
            candidate=self.candidate,
            recruiter=self.recruiter,
            log_date=timezone.now().date(),
        )
        JobLinkEntry.objects.create(
            submission_log=log,
            candidate=self.candidate,
            company_name='Acme',
            role_title='Workday Integration Specialist',
            job_url=portal_link,
            application_status='applied',
        )
        self.client.force_authenticate(user=self.recruiter)
        res = self.client.get(f'/api/recruiter/job-discovery/jobs/?candidate_id={self.candidate.id}&status=NOT_APPLIED')
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        returned_ids = [str(r['id']) for r in res.data['results']]
        self.assertNotIn(str(job.id), returned_ids)

    def test_apify_pay_per_event_cost_fallback_and_reconciliation(self):
        from unittest.mock import patch
        from decimal import Decimal
        from job_discovery.scraper.apify_client import _charged_cost
        from job_discovery.services.apify_reconciler import reconcile_apify_costs
        from job_discovery.models import ScraperExecution, ScraperCostRecord

        # Unsettled Apify PAY_PER_EVENT response: chargedEventCounts only has actor-start=1 even though 82 rows arrived
        unsettled_run = {
            'pricingInfo': {
                'pricingModel': 'PAY_PER_EVENT',
                'pricingPerEvent': {
                    'actorChargeEvents': {
                        'apify-actor-start': {'eventPriceUsd': 0.00005, 'isOneTimeEvent': True},
                        'apify-default-dataset-item': {'eventPriceUsd': 0.00475, 'isPrimaryEvent': True},
                    }
                },
            },
            'chargedEventCounts': {'apify-actor-start': 1},
        }
        computed = _charged_cost(unsettled_run, row_count=82)
        self.assertIsNotNone(computed)
        self.assertAlmostEqual(computed, 0.38955, places=5)

        # Reconcile stale $0.0001 cost record against settled Apify run API
        exec_obj = ScraperExecution.objects.create(
            status='completed',
            trigger_type='manual',
            total_cost_usd=Decimal('0.0001'),
            api_calls_count=1,
        )
        cost_rec = ScraperCostRecord.objects.create(
            execution=exec_obj,
            role_name='Workday Financials Consultant',
            source_portal='linkedin, indeed, glassdoor',
            api_calls=1,
            cost_usd=Decimal('0.0001'),
            cost_type='ACTUAL',
            provider='Apify',
            run_id='LN4pDyoJkFi9Fe4PS',
            items_count=82,
        )

        class _FakeResp:
            status_code = 200
            def json(self):
                return {'data': {'id': 'LN4pDyoJkFi9Fe4PS', 'usageTotalUsd': 0.38955}}

        with patch('job_discovery.services.apify_reconciler.requests.get', return_value=_FakeResp()):
            res = reconcile_apify_costs(token='apify_api_dummy', execution_id=exec_obj.id)

        self.assertEqual(res['updated_records'], 1)
        cost_rec.refresh_from_db()
        exec_obj.refresh_from_db()
        self.assertEqual(cost_rec.cost_usd, Decimal('0.3896'))
        self.assertEqual(exec_obj.total_cost_usd, Decimal('0.3896'))

    def test_list_executions_pagination_and_filters(self):
        from datetime import timedelta
        from job_discovery.models import ScraperExecution

        base_time = timezone.now() - timedelta(days=5)
        for i in range(25):
            ScraperExecution.objects.create(
                trigger_type='scheduled' if i % 2 == 0 else 'manual',
                status='completed' if i % 3 != 0 else 'failed',
                started_at=base_time + timedelta(hours=i),
            )

        self.client.force_authenticate(user=self.recruiter)

        # Page 1 and Page 2 should allow traversing all 25+ runs
        res_p1 = self.client.get('/api/admin/job-scraper/executions/?page=1&page_size=20')
        self.assertEqual(res_p1.status_code, status.HTTP_200_OK)
        self.assertGreaterEqual(res_p1.data['count'], 25)
        self.assertEqual(len(res_p1.data['results']), 20)
        self.assertEqual(res_p1.data['current_page'], 1)
        self.assertGreaterEqual(res_p1.data['num_pages'], 2)

        res_p2 = self.client.get('/api/admin/job-scraper/executions/?page=2&page_size=20')
        self.assertEqual(res_p2.status_code, status.HTTP_200_OK)
        self.assertEqual(res_p2.data['current_page'], 2)
        self.assertGreaterEqual(len(res_p2.data['results']), 5)

        # Filter by trigger_type=scheduled and status=completed
        res_sched = self.client.get('/api/admin/job-scraper/executions/?trigger_type=scheduled&status=completed&page_size=50')
        self.assertEqual(res_sched.status_code, status.HTTP_200_OK)
        self.assertTrue(len(res_sched.data['results']) >= 8)
        self.assertTrue(all(r['trigger_type'] == 'scheduled' and r['status'] == 'completed' for r in res_sched.data['results']))

        # Invalid page / out-of-bounds page_size are handled safely without 500
        res_bad = self.client.get('/api/admin/job-scraper/executions/?page=abc&page_size=500')
        self.assertEqual(res_bad.status_code, status.HTTP_200_OK)
        self.assertEqual(res_bad.data['current_page'], 1)
        self.assertEqual(res_bad.data['page_size'], 100)



