from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
ORCH_A = ROOT / "notebooks" / "00_ITGC_Orchestrator.py"
ORCH_B = ROOT / "notebooks" / "orchestratorNotebook.py"
ENV_DEV = ROOT / "Workload" / ".env.dev"
ENV_TEST = ROOT / "Workload" / ".env.test"


def _read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def test_orchestrator_sources_are_in_sync() -> None:
    assert _read(ORCH_A) == _read(ORCH_B)


def test_orchestrator_passes_client_and_lakehouse_params() -> None:
    source = _read(ORCH_A)
    assert 'calc_params["CLIENT_SHAREPOINT_FOLDER"] = client_sharepoint_folder' in source
    assert 'calc_params["LAKEHOUSE_PATH"] = lakehouse_path' in source


def test_orchestrator_reads_env_overrides() -> None:
    source = _read(ORCH_A)
    assert 'client_sharepoint_folder: str = os.environ.get("CLIENT_SHAREPOINT_FOLDER", "")' in source
    assert 'lakehouse_path: str = os.environ.get("LAKEHOUSE_PATH", "")' in source


def test_env_files_define_required_path_variables() -> None:
    for env_path in (ENV_DEV, ENV_TEST):
        content = _read(env_path)
        assert "LAKEHOUSE_PATH=" in content
        assert "CLIENT_SHAREPOINT_FOLDER=" in content


def test_orchestrator_has_single_success_print() -> None:
    source = _read(ORCH_A)
    assert source.count('print("\\n[orchestrator] All analyses completed successfully.")') == 1
