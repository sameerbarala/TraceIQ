from __future__ import annotations

from functools import lru_cache

from typing import Annotated

from pydantic import BeforeValidator
from pydantic_settings import BaseSettings, SettingsConfigDict


OptFloat = Annotated[float | None, BeforeValidator(lambda v: None if v in ("", None) else v)]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=(".env", "../.env"), extra="ignore")

    database_url: str = "sqlite:///./data/traceiq.db"
    secret_key: str = ""
    session_ttl_minutes: int = 480
    cookie_secure: bool = False
    cors_origins: str = "http://localhost:5173"
    login_max_attempts: int = 5
    login_window_seconds: int = 300

    bootstrap_admin_email: str = ""
    bootstrap_admin_password: str = ""
    demo_user_email: str = ""
    demo_user_password: str = ""

    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash-lite"
    gemini_timeout_seconds: float = 60
    gemini_max_retries: int = 2
    gemini_price_input_per_mtok: OptFloat = None
    gemini_price_output_per_mtok: OptFloat = None

    investigation_max_rounds: int = 2
    investigation_token_budget: int = 60000
    investigation_max_evidence: int = 40

    prometheus_url: str = "http://localhost:9090"
    jaeger_url: str = "http://localhost:16686"
    shopiq_log_dir: str = "./shopiq-logs"
    shopiq_gateway_url: str = "http://localhost:8080"
    shopiq_orders_url: str = ""
    shopiq_payment_url: str = ""
    shopiq_db_host: str = "shopiq-postgres"
    shopiq_probe_password: str = ""
    lab_token: str = ""
    fault_scenarios_file: str = "../fault-lab/scenarios/scenarios.json"
    ground_truth_file: str = "../evaluation/ground-truth/ground-truth.json"
    evaluation_results_dir: str = "/evaluation-results"
    run_worker: bool = True

    @property
    def cors_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
