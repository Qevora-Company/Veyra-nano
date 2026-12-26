import kestrel_app


def test_autostart_file_is_added_and_removed(tmp_path):
    path = tmp_path / "Startup" / "k.cmd"
    assert kestrel_app.toggle_autostart(path, r"D:\Kestrel\Kestrel.exe")
    assert r'"D:\Kestrel\Kestrel.exe" --auto' in path.read_text()
    assert not kestrel_app.toggle_autostart(path, "x") and not path.exists()


def test_only_one_training_at_a_time(tmp_path):
    first = kestrel_app.only_one(tmp_path / "l")
    assert first and kestrel_app.only_one(tmp_path / "l") is None
    first.close()
    assert kestrel_app.only_one(tmp_path / "l")
