"""区域循环随框数量变化，且不能修改工作流中的其他循环。"""
import copy
import unittest
from unittest.mock import patch

import server


class RegionTests(unittest.TestCase):
    def graph(self, count):
        return {
            "box": {"class_type": "CreateBoundingBoxes", "inputs": {
                "width": 896, "height": 1152,
                "editor_state": {"__value__": [{"x": 0, "y": 0, "width": 50,
                                                "height": 50, "metadata": {"desc": "test"}}] * count}}},
            "array": {"class_type": "ConvertArrayToString", "inputs": {"array": ["box", 2]}},
            "seed": {"class_type": "CreateList", "inputs": {"inputs.input1": ["array", 0]}},
            "loop": {"class_type": "StartLoop", "inputs": {
                "mode": "For", "initial_iteration_value": ["seed", 0], "mode.max_iteration": 12}},
            "aspect": {"class_type": "StartLoop", "inputs": {
                "mode": "simple", "mode.num_iterations": 20}},
        }

    def test_counts_and_other_loop(self):
        for count in (1, 8, 12, 15):
            with self.subTest(count=count):
                graph = self.graph(count)
                aspect = copy.deepcopy(graph["aspect"])
                server.sync_region_loops(graph)
                self.assertEqual(graph["loop"]["inputs"]["mode.max_iteration"], count)
                self.assertEqual(graph["aspect"], aspect)

    def test_empty_rejected_before_submit(self):
        with self.assertRaisesRegex(ValueError, "至少添加一个区域"):
            server.sync_region_loops(self.graph(0))

    def test_region_slot_detected(self):
        graph = {"box": self.graph(2)["box"]}
        with patch.object(server, "node_spec", return_value={
            "editor_state": ["BOUNDING_BOXES", {}], "width": ["INT", {}], "height": ["INT", {}],
        }):
            result = server.analyze_graph(graph)
        slot = next(s for s in result["slots"] if s["input"] == "editor_state")
        self.assertEqual(slot["kind"], "regions")
        self.assertEqual(len(slot["value"]["__value__"]), 2)


if __name__ == "__main__":
    unittest.main()
