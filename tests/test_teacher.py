import json

from kestrel.teacher import collect


def test_teacher_examples_are_filtered_and_not_repeated(tmp_path):
    replies = iter(['"Do cats sleep a lot?"', "Yes, they do.",
                    "two\nlines",
                    "Do cats sleep a lot?", "Again.",
                    "What is rain?", "<tool_call>x</tool_call>",
                    "What is snow?", "Frozen water."])
    assert collect(lambda messages: next(replies), [tmp_path], count=2, seed=1, log=lambda _: None) == 2
    rows = [json.loads(x) for x in (tmp_path / "teacher.jsonl").read_text().splitlines()]
    assert [r["question"] for r in rows] == ["Do cats sleep a lot?", "What is snow?"]
