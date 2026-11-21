from __future__ import annotations

import base64
import json
import tomllib
from pathlib import Path

import httpx
import pytest
import yaml

from app.config import ConfigManager, ConfigurationError
from app.main import create_app
from app.secret_store import SecretStore, SecretStoreError
from app.settings import Settings


PROVIDER_ENV_VARS = {
    "xkiro": "HOPEXAI_XKIRO_API_KEY",
    "openrouter": "HOPEXAI_OPENROUTER_API_KEY",
    "nvidia": "HOPEXAI_NVIDIA_API_KEY",
    "tokenharbor": "HOPEXAI_TOKENHARBOR_API_KEY",
    "google_gemini": "HOPEXAI_GOOGLE_GEMINI_API_KEY",
}


def test_vercel_copies_the_active_project_config_into_ephemeral_runtime(tmp_path, monkeypatch):
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.setenv("HOPEXAI_RUNTIME_DIR", str(tmp_path / "runtime"))
    monkeypatch.setenv("HOPEXAI_CONFIG", str(tmp_path / "ignored.yaml"))
    monkeypatch.setenv("HOPEXAI_CONFIG_YAML", "ignored old environment config")
    monkeypatch.setenv("DATABASE_URL", "postgresql://ignored.example/ignored")
    monkeypatch.setenv("HOPEXAI_VERCEL_PROXY_SECRET", "legacy-proxy-secret")
    project_config = Path(__file__).resolve().parents[1] / "config" / "hopexai.config.yaml"

    settings = Settings.from_env()

    assert settings.vercel_runtime is True
    assert settings.auto_create_schema is True
    assert settings.database_url.startswith("sqlite+aiosqlite:////")
    assert str(tmp_path / "runtime" / "var" / "hopexai.db") in settings.database_url
    assert settings.config_path.read_text("utf-8") == project_config.read_text("utf-8")
    assert settings.public_origin is None
    assert settings.vercel_proxy_secret is None


@pytest.mark.asyncio
async def test_vercel_key_generation_works_with_project_config_and_stable_master_key(tmp_path, monkeypatch):
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.setenv("HOPEXAI_MASTER_KEY", base64.urlsafe_b64encode(b"v" * 32).decode("ascii").rstrip("="))
    monkeypatch.setenv("HOPEXAI_RUNTIME_DIR", str(tmp_path / "runtime"))
    for variable in PROVIDER_ENV_VARS.values():
        monkeypatch.setenv(variable, f"test-secret-for-{variable}")
    app = create_app(Settings.from_env())

    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="https://hopexfreeai.vercel.app",
        ) as client:
            page = await client.get("/")
            issued = await client.post(
                "/api/keys",
                json={},
                headers={"Origin": "https://hopexfreeai.vercel.app"},
            )
            assert page.status_code == 200
            assert issued.status_code == 200, issued.text
            api_key = issued.json()["api_key"]
            assert api_key.startswith("hx_v1.")
            models = await client.get("/v1/models", headers={"Authorization": f"Bearer {api_key}"})
            assert models.status_code == 200, models.text


def test_active_provider_credentials_are_environment_references():
    active = Path(__file__).resolve().parents[1] / "config" / "hopexai.config.yaml"
    raw = yaml.safe_load(active.read_text("utf-8"))
    configured = {
        provider["name"]: provider["base_urls"][0]["api_keys"]
        for provider in raw["providers"]
    }

    assert configured == {
        provider: [f"${{{variable}}}"]
        for provider, variable in PROVIDER_ENV_VARS.items()
    }
    chat_providers = {"xkiro", "openrouter", "nvidia", "tokenharbor"}
    for provider in raw["providers"]:
        if provider["name"] in chat_providers:
            assert provider["base_urls"][0]["endpoint_overrides"]["chat_completions"] == "chat/completions"


def test_provider_keys_resolve_from_server_environment_variables(tmp_path, monkeypatch):
    for variable in PROVIDER_ENV_VARS.values():
        monkeypatch.setenv(variable, f"test-secret-for-{variable}")
    active = Path(__file__).resolve().parents[1] / "config" / "hopexai.config.yaml"
    raw = active.read_bytes()
    settings = Settings(
        database_url=f"sqlite+aiosqlite:///{tmp_path / 'test.db'}",
        config_path=tmp_path / "hopexai.config.yaml",
        state_dir=tmp_path / "state",
    )
    config = ConfigManager(settings, SecretStore(settings.state_dir))._parse_and_validate(raw)

    resolved = {
        provider.name: provider.base_urls[0].api_keys[0].get_secret_value()
        for provider in config.providers
    }
    assert resolved == {
        provider: f"test-secret-for-{variable}"
        for provider, variable in PROVIDER_ENV_VARS.items()
    }


def test_missing_provider_environment_variable_fails_without_exposing_a_secret(tmp_path, monkeypatch):
    for variable in PROVIDER_ENV_VARS.values():
        monkeypatch.setenv(variable, f"test-secret-for-{variable}")
    monkeypatch.delenv(PROVIDER_ENV_VARS["xkiro"])
    active = Path(__file__).resolve().parents[1] / "config" / "hopexai.config.yaml"
    settings = Settings(
        database_url=f"sqlite+aiosqlite:///{tmp_path / 'test.db'}",
        config_path=tmp_path / "hopexai.config.yaml",
        state_dir=tmp_path / "state",
    )

    with pytest.raises(ConfigurationError) as raised:
        ConfigManager(settings, SecretStore(settings.state_dir))._parse_and_validate(active.read_bytes())

    assert PROVIDER_ENV_VARS["xkiro"] in raised.value.details[0]
    assert "test-secret-for" not in str(raised.value.details)


def test_config_folder_has_one_active_editable_config_not_example_files():
    config_dir = Path(__file__).resolve().parents[1] / "config"
    assert (config_dir / "hopexai.config.yaml").is_file()
    assert not list(config_dir.glob("*.example.yaml"))


def test_vercel_requires_a_stable_master_key_instead_of_a_function_local_random_key(tmp_path, monkeypatch):
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.delenv("HOPEXAI_MASTER_KEY", raising=False)
    state_dir = tmp_path / "state"

    with pytest.raises(SecretStoreError, match="HOPEXAI_MASTER_KEY is required on Vercel"):
        SecretStore(state_dir).ensure()

    assert not state_dir.exists()


def test_vercel_entrypoint_and_function_settings_are_single_backend():
    root = Path(__file__).resolve().parents[1]
    vercel = json.loads((root / "vercel.json").read_text("utf-8"))
    project = tomllib.loads((root / "pyproject.toml").read_text("utf-8"))

    assert project["tool"]["vercel"]["entrypoint"] == "app.main:app"
    assert "app/main.py" in vercel["functions"]
    assert vercel["functions"]["app/main.py"]["maxDuration"] == 300
    include_files = vercel["functions"]["app/main.py"]["includeFiles"]
    assert isinstance(include_files, str)
    assert include_files == "{app/static/**,config/hopexai.config.yaml}"
    assert vercel.get("rewrites") is None
