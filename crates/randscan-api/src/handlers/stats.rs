use crate::{state::AppState, ApiResult};
use axum::{extract::State, Json};
use randscan_core::NetworkStats;
use randscan_db as db;

/// GET /api/v1/stats
pub async fn get_stats(State(state): State<AppState>) -> ApiResult<Json<NetworkStats>> {
    Ok(Json(db::get_network_stats(state.db.inner()).await?.into()))
}

/// One point of `GET /stats/transactions`.
#[derive(Debug, Clone, serde::Serialize)]
pub struct TxHistoryPoint {
    /// Start of the bucket, unix ms (UTC).
    pub t: i64,
    /// Transactions sealed in blocks stamped inside the bucket.
    pub count: i64,
    /// All transactions since genesis up to the end of the bucket.
    pub total: i64,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct TxHistory {
    /// Bucket width: one hour while the chain is up to 30 days old, one day after that.
    pub bucket_ms: i64,
    pub points: Vec<TxHistoryPoint>,
}

const HOUR_MS: i64 = 3_600_000;
const DAY_MS: i64 = 24 * HOUR_MS;
const HISTORY_TTL: std::time::Duration = std::time::Duration::from_secs(60);

static HISTORY_CACHE: std::sync::Mutex<Option<(std::time::Instant, TxHistory)>> =
    std::sync::Mutex::new(None);

/// Bucket width for a chain that has run `span_ms`: hourly up to 30 days (≤ 720 points), daily after.
pub fn history_bucket_ms(span_ms: i64) -> i64 {
    if span_ms <= 30 * DAY_MS {
        HOUR_MS
    } else {
        DAY_MS
    }
}

/// GET /api/v1/stats/transactions — transactions per bucket and the running total since genesis.
/// The aggregate reads every block row, so the answer is cached for a minute.
pub async fn tx_history(State(state): State<AppState>) -> ApiResult<Json<TxHistory>> {
    if let Some((at, cached)) = HISTORY_CACHE.lock().unwrap().as_ref() {
        if at.elapsed() < HISTORY_TTL {
            return Ok(Json(cached.clone()));
        }
    }
    let pool = state.db.inner();
    let bucket_ms = match db::block_time_span(pool).await? {
        Some((lo, hi)) => history_bucket_ms(hi - lo),
        None => HOUR_MS,
    };
    let points = db::tx_history(pool, bucket_ms)
        .await?
        .into_iter()
        .map(|r| TxHistoryPoint {
            t: r.t,
            count: r.count,
            total: r.total,
        })
        .collect();
    let history = TxHistory { bucket_ms, points };
    *HISTORY_CACHE.lock().unwrap() = Some((std::time::Instant::now(), history.clone()));
    Ok(Json(history))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bucket_is_hourly_for_a_month_then_daily() {
        assert_eq!(history_bucket_ms(0), HOUR_MS);
        assert_eq!(history_bucket_ms(30 * DAY_MS), HOUR_MS);
        assert_eq!(history_bucket_ms(30 * DAY_MS + 1), DAY_MS);
    }
}
