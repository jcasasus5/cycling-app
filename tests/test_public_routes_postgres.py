import os
from pathlib import Path
import subprocess

import pytest


@pytest.mark.parametrize("script", ["public_routes.sql", "best_ride_effort.sql", "climb_records.sql", "blog.sql"])
def test_permissions_in_disposable_postgres(script):
    container = os.getenv("CYCLING_TEST_POSTGRES_CONTAINER")
    if not container:
        pytest.skip("Set CYCLING_TEST_POSTGRES_CONTAINER to a disposable migrated PostgreSQL container")
    sql = Path(__file__).with_name("sql").joinpath(script).read_text()
    result = subprocess.run(
        ["docker", "exec", "-i", container, "psql", "-X", "-U", "postgres", "-v", "ON_ERROR_STOP=1"],
        input=sql, text=True, capture_output=True, timeout=60,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    print(result.stderr)
