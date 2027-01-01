from __future__ import annotations

import json
import unittest

from app.tools import TOOLS, questions_of


class QuestionCardTests(unittest.TestCase):
    def test_question_card_has_no_count_length_or_option_caps(self):
        questions = [
            {"question": f"Question {i} " + "x" * 900, "type": "single",
             "options": [f"Option {j} " + "y" * 300 for j in range(15)]}
            for i in range(25)
        ]
        parsed = questions_of({"questions": questions})
        self.assertEqual(len(parsed), 25)
        self.assertEqual(len(parsed[0]["options"]), 15)
        self.assertGreater(len(parsed[0]["question"]), 900)
        self.assertEqual(parsed[0]["type"], "single")

    def test_question_card_accepts_a_json_string_of_questions(self):
        parsed = questions_of({"questions": json.dumps([
            {"question": "Pick one", "options": ["A", "B"]},
            {"question": "Explain", "type": "text"},
        ])})
        self.assertEqual([item["question"] for item in parsed], ["Pick one", "Explain"])
        self.assertEqual([item["type"] for item in parsed], ["single", "text"])

    def test_ask_user_schema_has_no_question_cap(self):
        ask = next(tool for tool in TOOLS if tool["function"]["name"] == "ask_user")
        schema = json.dumps(ask)
        self.assertNotIn("maxItems", schema)
        self.assertIn("Any number of questions", schema)


if __name__ == "__main__":
    unittest.main()
