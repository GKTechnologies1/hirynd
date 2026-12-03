from django.core.management.base import BaseCommand
from job_discovery.services.apify_reconciler import reconcile_apify_costs


class Command(BaseCommand):
    help = 'Reconciles historical ScraperCostRecord and ScraperExecution totals with settled Apify usageTotalUsd values.'

    def add_arguments(self, parser):
        parser.add_argument(
            '--max-runs',
            type=int,
            default=2500,
            help='Maximum number of recent Apify runs to fetch during reconciliation (default: 2500).',
        )

    def handle(self, *args, **options):
        max_runs = options.get('max_runs', 2500)
        result = reconcile_apify_costs(max_runs=max_runs)
        if result.get('error'):
            self.stderr.write(self.style.ERROR(f"Reconciliation error: {result['error']}"))
            return
        self.stdout.write(
            self.style.SUCCESS(
                f"Reconciled {result['updated_records']} cost record(s) across "
                f"{result['updated_executions']} execution(s) "
                f"(net delta: ${result.get('total_cost_delta_usd', 0.0):+.4f})."
            )
        )
