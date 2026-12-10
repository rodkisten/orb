//! Fail-closed Cloudflare Access token verification.
use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode, decode_header, jwk::JwkSet};
use serde::Deserialize;
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

#[derive(Deserialize)]
struct Claims {
    #[serde(rename = "sub")]
    subject: String,
}

/// Trusted issuer and audience are configured by the operator, never by requests.
pub struct Access {
    issuer: String,
    audience: String,
    client: reqwest::Client,
    keys: Mutex<Option<(Instant, JwkSet)>>,
    last_refresh: Mutex<Option<Instant>>,
}

impl Access {
    pub fn new(team: &str, audience: String) -> Option<Self> {
        if team.is_empty()
            || audience.is_empty()
            || !team
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        {
            return None;
        }
        Some(Self {
            issuer: format!("https://{team}.cloudflareaccess.com"),
            audience,
            client: reqwest::Client::builder()
                .timeout(Duration::from_secs(5))
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .ok()?,
            keys: Mutex::new(None),
            last_refresh: Mutex::new(None),
        })
    }

    /// Reject missing, expired, incorrectly signed or incorrectly scoped tokens.
    pub async fn verify(&self, token: &str) -> bool {
        if token.len() > 16384 {
            return false;
        }
        let Ok(header) = decode_header(token) else {
            return false;
        };
        if header.alg != Algorithm::RS256 {
            return false;
        }
        let Some(kid) = header.kid else {
            return false;
        };
        let mut cache = self.keys.lock().await;
        if cache.as_ref().is_none_or(|(at, keys)| {
            at.elapsed() >= Duration::from_secs(300) || keys.find(&kid).is_none()
        }) {
            let mut last = self.last_refresh.lock().await;
            if last.is_some_and(|at| at.elapsed() < Duration::from_secs(10)) {
                return false;
            }
            *last = Some(Instant::now());
            let Ok(response) = self
                .client
                .get(format!("{}/cdn-cgi/access/certs", self.issuer))
                .send()
                .await
            else {
                return false;
            };
            let Ok(response) = response.error_for_status() else {
                return false;
            };
            let Ok(keys) = response.json::<JwkSet>().await else {
                return false;
            };
            *cache = Some((Instant::now(), keys));
        }
        let Some((_, keys)) = cache.as_ref() else {
            return false;
        };
        let Some(jwk) = keys.find(&kid) else {
            return false;
        };
        let Ok(key) = DecodingKey::from_jwk(jwk) else {
            return false;
        };
        self.verify_signature(token, &key)
    }

    fn verify_signature(&self, token: &str, key: &DecodingKey) -> bool {
        let mut validation = Validation::new(Algorithm::RS256);
        validation.set_issuer(&[&self.issuer]);
        validation.set_audience(&[&self.audience]);
        validation.set_required_spec_claims(&["exp", "iss", "aud", "sub"]);
        validation.leeway = 0;
        validation.validate_nbf = true;
        decode::<Claims>(token, key, &validation).is_ok_and(|data| !data.claims.subject.is_empty())
    }
}
