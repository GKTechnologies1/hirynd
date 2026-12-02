"""
Apify Billing Audit & Cost Reconciliation Service.

Reconciles Hyrind's `ScraperCostRecord` and `ScraperExecution.total_cost_usd`
against settled `usageTotalUsd` amounts reported by Apify's `/v2/actor-runs`
and `/v2/users/me/usage/monthly` endpoints.
"""

import logging
import os
from datetime import datetime, timedelta, timezone as dt_timezone
from decimal import Decimal
from typing import Any, Dict, List, Optional

import requests
from django.conf import settings
from django.core.cache import cache
from django.db.models import Sum
from django.utils import timezone

from ..core import conf
from ..models import ScraperCostRecord, ScraperExecution

logger = logging.getLogger('job_discovery')

KNOWN_ACTOR_META = {
    'HzvpqlBISk1PaUKJ3': {
        'slug': 'flash_scraper/multi-jobboard-scraper',
        'portal_label': 'LinkedIn, Indeed, Glassdoor',
    },
    'OU9FGIiywIVyDbcVp': {
        'slug': 'solidcode/dice-scraper',
        'portal_label': 'Dice',
    },
    'CjdD91dEgqPo0wIVi': {
        'slug': 'unfenced-group/monster-scraper',
        'portal_label': 'Monster',
    },
    '78akVhKqjDtMKtIfv': {
        'slug': 'memo23/ziprecruiter-scraper',
        'portal_label': 'ZipRecruiter',
    },
    's3dtSTZSZWFtAVLn5': {
        'slug': 'fantastic-jobs/career-site-job-listing-api',
        'portal_label': 'Career Site Job Listing API (Direct Console)',
    },
}

APIFY_CYCLE_SUMMARY_CACHE_KEY = 'apify_billing_cycle_summary_v1'


def get_apify_token() -> Optional[str]:
    tok = getattr(conf, 'get_apify_token', lambda: None)()
    if not tok:
        tok = os.getenv('APIFY_API_TOKEN', '').strip().strip('"\'').replace('\n', '').replace('\r', '')
    return tok or None


def apify_headers(token: str) -> Dict[str, str]:
    """Builds Bearer auth headers so Apify tokens never appear in URLs or tracebacks."""
    return {'Authorization': f'Bearer {token}'}


def _utc_iso_to_db_datetime(iso_str: Optional[str]) -> Optional[datetime]:
    """Converts a UTC ISO timestamp from Apify into a DB-compatible naive/aware datetime."""
    if not iso_str:
        return None
    try:
        normalized = iso_str.strip()
        if normalized.endswith('Z'):
            normalized = normalized[:-1] + '+00:00'
        dt = datetime.fromisoformat(normalized)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=dt_timezone.utc)
        local_dt = dt.astimezone(timezone.get_current_timezone())
        return local_dt.replace(tzinfo=None) if not settings.USE_TZ else local_dt
    except Exception:
        return None


def _resolve_actor_label(actor_id: str, token: Optional[str] = None) -> Dict[str, str]:
    if not actor_id:
        return {'slug': 'unknown', 'portal_label': 'Unknown'}
    if actor_id in KNOWN_ACTOR_META:
        return KNOWN_ACTOR_META[actor_id]

    cache_key = f'apify_actor_meta_{actor_id}'
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    meta = {'slug': actor_id, 'portal_label': actor_id}
    if token:
        try:
            r = requests.get(
                f'https://api.apify.com/v2/acts/{actor_id}',
                headers=apify_headers(token),
                timeout=5,
            )
            if r.status_code == 200:
                d = r.json().get('data') or {}
                uname = d.get('username') or ''
                name = d.get('name') or actor_id
                slug = f'{uname}/{name}' if uname else name
                meta = {'slug': slug, 'portal_label': d.get('title') or slug}
        except Exception:
            pass
    cache.set(cache_key, meta, 3600)
    return meta


def fetch_apify_runs(token: str, since_iso: Optional[str] = None, max_runs: int = 2500) -> List[Dict[str, Any]]:
    """Fetches recent Apify actor runs in descending chronological order."""
    all_items: List[Dict[str, Any]] = []
    offset = 0
    while offset < max_runs:
        batch_limit = min(1000, max_runs - offset)
        resp = requests.get(
            f'https://api.apify.com/v2/actor-runs?limit={batch_limit}&offset={offset}&desc=true',
            headers=apify_headers(token),
            timeout=15,
        )
        if resp.status_code != 200:
            break
        items = (resp.json().get('data') or {}).get('items') or []
        if not items:
            break
        stop = False
        for it in items:
            started = it.get('startedAt') or ''
            if since_iso and started and started < since_iso:
                stop = True
                break
            all_items.append(it)
        if stop or len(items) < batch_limit:
            break
        offset += len(items)
    return all_items


def fetch_apify_cycle_summary(token: Optional[str] = None, force_refresh: bool = False) -> Dict[str, Any]:
    """
    Returns live Apify billing cycle totals and per-actor breakdown (cached 60s),
    compared alongside Hyrind DB cost totals for the same billing window.
    """
    if not token:
        token = get_apify_token()

    if not token:
        return {
            'configured': False,
            'error': 'APIFY_API_TOKEN is not configured.',
        }

    if not force_refresh:
        cached = cache.get(APIFY_CYCLE_SUMMARY_CACHE_KEY)
        if cached is not None:
            return cached

    try:
        headers = apify_headers(token)
        usage_resp = requests.get('https://api.apify.com/v2/users/me/usage/monthly', headers=headers, timeout=10)
        limits_resp = requests.get('https://api.apify.com/v2/users/me/limits', headers=headers, timeout=10)

        if usage_resp.status_code != 200:
            return {
                'configured': True,
                'error': f'Apify usage API returned HTTP {usage_resp.status_code}',
            }

        usage_data = usage_resp.json().get('data') or {}
        cycle = usage_data.get('usageCycle') or {}
        cycle_start = cycle.get('startAt')
        cycle_end = cycle.get('endAt')

        service_usage = usage_data.get('monthlyServiceUsage') or {}
        actor_spend_usd = float(
            (service_usage.get('PAID_ACTORS_PER_EVENT') or {}).get('amountAfterVolumeDiscountUsd') or 0.0
        )
        cycle_total_usd = float(usage_data.get('totalUsageCreditsUsdAfterVolumeDiscount') or 0.0)
        platform_usd = max(0.0, cycle_total_usd - actor_spend_usd)

        monthly_limit_usd = None
        remaining_usd = None
        exceeded = False
        if limits_resp.status_code == 200:
            ldata = limits_resp.json().get('data') or {}
            limit_val = (ldata.get('limits') or {}).get('maxMonthlyUsageUsd')
            used_val = (ldata.get('current') or {}).get('monthlyUsageUsd')
            if limit_val is not None:
                monthly_limit_usd = round(float(limit_val), 2)
                effective_used = float(used_val if used_val is not None else cycle_total_usd)
                remaining_usd = round(max(0.0, monthly_limit_usd - effective_used), 2)
                exceeded = bool(monthly_limit_usd > 0 and effective_used >= monthly_limit_usd)

        # Aggregate Apify actor runs inside the active billing cycle
        runs = fetch_apify_runs(token, since_iso=cycle_start, max_runs=2500)
        by_actor_map: Dict[str, Dict[str, Any]] = {}
        apify_run_id_set = set()
        for r in runs:
            rid = r.get('id')
            if rid:
                apify_run_id_set.add(rid)
            act_id = r.get('actId') or 'unknown'
            usd = float(r.get('usageTotalUsd') or 0.0)
            st = (r.get('status') or 'UNKNOWN').upper()
            bucket = by_actor_map.get(act_id)
            if not bucket:
                meta = _resolve_actor_label(act_id, token)
                bucket = {
                    'actor_id': act_id,
                    'actor_name': meta['slug'],
                    'portal_label': meta['portal_label'],
                    'runs_count': 0,
                    'succeeded_count': 0,
                    'aborted_or_failed_count': 0,
                    'total_usd': 0.0,
                }
                by_actor_map[act_id] = bucket
            bucket['runs_count'] += 1
            if st == 'SUCCEEDED':
                bucket['succeeded_count'] += 1
            else:
                bucket['aborted_or_failed_count'] += 1
            bucket['total_usd'] += usd

        by_actor = sorted(
            [
                {**v, 'total_usd': round(v['total_usd'], 4)}
                for v in by_actor_map.values()
            ],
            key=lambda x: -x['total_usd'],
        )

        # Compare against Hyrind DB records inside the same cycle window
        db_qs = ScraperCostRecord.objects.all()
        if cycle_start:
            cycle_start_dt = _utc_iso_to_db_datetime(cycle_start)
            db_qs = db_qs.filter(created_at__gte=cycle_start_dt or cycle_start[:10])
        db_cycle_total = float(db_qs.aggregate(s=Sum('cost_usd'))['s'] or 0.0)
        db_cycle_calls = db_qs.count()
        unreconciled_records = db_qs.filter(cost_usd__lte=Decimal('0.0002'), items_count__gt=0).count()

        result = {
            'configured': True,
            'cycle_start': cycle_start,
            'cycle_end': cycle_end,
            'apify_cycle_total_usd': round(cycle_total_usd, 4),
            'apify_actor_spend_usd': round(actor_spend_usd, 4),
            'apify_platform_usage_usd': round(platform_usd, 4),
            'apify_monthly_limit_usd': monthly_limit_usd,
            'apify_remaining_usd': remaining_usd,
            'apify_quota_exceeded': exceeded,
            'apify_actor_runs_count': len(runs),
            'db_cycle_total_usd': round(db_cycle_total, 4),
            'db_cycle_calls_count': db_cycle_calls,
            'discrepancy_usd': round(actor_spend_usd - db_cycle_total, 4),
            'unreconciled_underbilled_count': unreconciled_records,
            'by_apify_actor': by_actor,
        }
        cache.set(APIFY_CYCLE_SUMMARY_CACHE_KEY, result, 60)
        return result
    except Exception as exc:
        logger.warning(f"[ApifyReconciler] Failed to fetch Apify cycle summary: {exc}")
        return {
            'configured': True,
            'error': f'Unable to reach Apify billing API: {exc}',
        }


def reconcile_apify_costs(
    token: Optional[str] = None,
    execution_id: Optional[Any] = None,
    max_runs: int = 2500,
) -> Dict[str, Any]:
    """
    Reconciles `ScraperCostRecord.cost_usd` and parent `ScraperExecution.total_cost_usd`
    against settled `usageTotalUsd` values from Apify.
    """
    if not token:
        token = get_apify_token()
    if not token:
        return {'updated_records': 0, 'updated_executions': 0, 'error': 'APIFY_API_TOKEN not configured'}

    qs = ScraperCostRecord.objects.exclude(run_id='').exclude(run_id='ats_direct_public')
    if execution_id is not None:
        qs = qs.filter(execution_id=execution_id)

    records = list(qs)
    if not records:
        return {'updated_records': 0, 'updated_executions': 0, 'total_cost_delta_usd': 0.0}

    run_cost_map: Dict[str, float] = {}
    if execution_id is not None and len(records) <= 25:
        for rec in records:
            rid = (rec.run_id or '').strip()
            if not rid or rid in run_cost_map:
                continue
            try:
                r = requests.get(
                    f'https://api.apify.com/v2/actor-runs/{rid}',
                    headers=apify_headers(token),
                    timeout=6,
                )
                if r.status_code == 200:
                    usd = (r.json().get('data') or {}).get('usageTotalUsd')
                    if usd is not None:
                        run_cost_map[rid] = float(usd)
            except Exception:
                pass
    else:
        earliest = min((r.created_at for r in records if r.created_at), default=None)
        since_iso = (
            (earliest - timedelta(days=1)).strftime('%Y-%m-%dT00:00:00Z')
            if earliest else None
        )
        apify_runs = fetch_apify_runs(token, since_iso=since_iso, max_runs=max_runs)
        for ar in apify_runs:
            rid = ar.get('id')
            usd = ar.get('usageTotalUsd')
            if rid and usd is not None:
                run_cost_map[rid] = float(usd)

    updated_records = 0
    touched_execution_ids = set()
    delta_usd = 0.0

    for rec in records:
        rid = (rec.run_id or '').strip()
        if rid not in run_cost_map:
            continue
        settled_val = round(float(run_cost_map[rid]), 4)
        old_val = float(rec.cost_usd or 0.0)
        if abs(settled_val - old_val) >= 0.0001 or rec.cost_type != 'ACTUAL':
            rec.cost_usd = Decimal(f'{settled_val:.4f}')
            rec.cost_type = 'ACTUAL'
            rec.provider = 'Apify'
            rec.save(update_fields=['cost_usd', 'cost_type', 'provider'])
            updated_records += 1
            delta_usd += (settled_val - old_val)
            if rec.execution_id:
                touched_execution_ids.add(rec.execution_id)

    if execution_id is not None:
        touched_execution_ids.add(execution_id)

    updated_executions = 0
    for ex_id in touched_execution_ids:
        ex_sum = ScraperCostRecord.objects.filter(execution_id=ex_id).aggregate(s=Sum('cost_usd'))['s']
        if ex_sum is not None:
            ScraperExecution.objects.filter(id=ex_id).update(total_cost_usd=ex_sum)
            updated_executions += 1

    cache.delete(APIFY_CYCLE_SUMMARY_CACHE_KEY)

    return {
        'updated_records': updated_records,
        'updated_executions': updated_executions,
        'total_cost_delta_usd': round(delta_usd, 4),
    }
