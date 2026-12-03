from django.core.management.base import BaseCommand
from candidates.models import Candidate, ClientIntake


class Command(BaseCommand):
    help = 'Backfills Candidate.desired_years_of_experience from ClientIntake JSON data when unset.'

    def handle(self, *args, **options):
        updated = 0
        for intake in ClientIntake.objects.select_related('candidate').all():
            cand = intake.candidate
            if not cand:
                continue
            data = intake.data or {}
            raw_exp = data.get('desired_exp_years') or data.get('desired_years_of_experience') or ''
            exp_str = str(raw_exp).strip()
            if exp_str and not (cand.desired_years_of_experience or '').strip():
                cand.desired_years_of_experience = exp_str[:50]
                cand.save(update_fields=['desired_years_of_experience'])
                updated += 1
        self.stdout.write(self.style.SUCCESS(f'Synced desired_years_of_experience for {updated} candidate(s).'))
