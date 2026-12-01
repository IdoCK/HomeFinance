import pytest

from build import reserve_build_directories


def test_build_refuses_existing_output_without_changing_files(tmp_path):
    output = tmp_path / 'existing-release'
    output.mkdir()
    prior = output / 'HomeFinance.exe'
    prior.write_bytes(b'previous release')
    with pytest.raises(ValueError, match='Use a new directory'):
        reserve_build_directories(output, tmp_path / 'new-work')
    assert prior.read_bytes() == b'previous release'
    assert not (tmp_path / 'new-work').exists()


def test_build_rejects_nested_directories_before_creating_any(tmp_path):
    output = tmp_path / 'release'
    with pytest.raises(ValueError, match='must be separate'):
        reserve_build_directories(output, output / 'work')
    assert not output.exists()


def test_build_reserves_distinct_new_directories(tmp_path):
    output, work = tmp_path / 'release', tmp_path / 'work'
    reserve_build_directories(output, work)
    assert output.is_dir() and work.is_dir()
