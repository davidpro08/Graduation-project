"""모델을 로드하지 않고 실제 API의 선택지·확률 계약을 검증한다."""
import copy
import unittest
from jev_server import prepare_row, present_result, LABELS, COORDINATES, OPTION_IDS


class JevContractTests(unittest.TestCase):
    def setUp(self):
        self.payload = {"version": "persona-opinion-v1", "persona": {"id": "a" * 32, "persona": "합성 페르소나"}, "topic": {"proposition": "증빙이 있는 지각은 면제한다"}}
        self.manifest = {"engine_revision": "a" * 40, "brain_revision": "b" * 40}

    def test_each_winning_label_has_canonical_position_and_conditional_score(self):
        row = prepare_row(self.payload)
        for winner in range(5):
            probabilities = [0.1] * 5
            probabilities[winner] = 0.6
            value = present_result(row, {"option_ids": OPTION_IDS, "probabilities": probabilities, "input_tokens": 100, "forward_seconds": 0.25}, self.manifest)
            self.assertEqual(value["personaId"], "a" * 32)
            self.assertEqual(value["opinion"]["agreement"], COORDINATES[winner])
            self.assertEqual(value["opinion"]["opinion"], LABELS[winner])
            self.assertEqual(value["opinion"]["confidence"], 0.6)
            self.assertEqual(value["opinion"]["scoreKind"], "conditional_option_probability")
            self.assertNotIn("answer", value["opinion"])

    def test_invalid_probability_vectors_or_reordered_slots_rejected(self):
        row = prepare_row(self.payload)
        for probabilities in [[0.2] * 4, [0.3] * 5, [float("nan")] * 5, [-0.1, 0.1, 0.2, 0.3, 0.5], [True, 0, 0, 0, 0]]:
            with self.assertRaises(ValueError):
                present_result(row, {"option_ids": OPTION_IDS, "probabilities": probabilities}, self.manifest)
        with self.assertRaises(ValueError):
            present_result(row, {"option_ids": list(reversed(OPTION_IDS)), "probabilities": [0.2] * 5}, self.manifest)

    def test_dynamic_numeric_options(self):
        payload = copy.deepcopy(self.payload)
        payload["version"] = "persona-opinion-v2"
        payload["topic"]["answerSchema"] = {"kind": "numeric", "options": [{"id": "o1", "label": "만원 미만", "min": 0, "max": 10000}, {"id": "o2", "label": "만원 이상", "min": 10000, "max": None}, {"id": "o0", "label": "보류"}]}
        row = prepare_row(payload)
        value = present_result(row, {"option_ids": ["o1", "o2", "o0"], "probabilities": [0.1, 0.8, 0.1], "input_tokens": 100, "forward_seconds": 0.1}, self.manifest)
        self.assertEqual(value["version"], "persona-opinion-v2")
        self.assertEqual(value["opinion"]["optionId"], "o2")
        self.assertNotIn("numericValue", value["opinion"])

    def test_missing_source_and_invalid_requests_rejected(self):
        for field in ["version", "persona", "topic"]:
            payload = copy.deepcopy(self.payload)
            del payload[field]
            with self.assertRaises(ValueError):
                prepare_row(payload)
        for persona in [{"id": "../x", "persona": "합성"}, {"id": "a" * 32, "persona": ""}]:
            with self.assertRaises(ValueError):
                prepare_row({**self.payload, "persona": persona})




class ClaimPairTests(unittest.TestCase):
    def test_pair_contract_and_classification(self):
        from jev_server import prepare_claim_pair, present_result, CLAIM_OPTIONS
        reference = {"message": {"id": "a", "text": "제출한다"}, "claim": {"evidence": "제출한다", "subject": None, "predicate": "제출하다", "object": None, "polarity": "positive", "qualifiers": []}}
        payload = {"version": "claim-pair-v1", "left": reference, "right": copy.deepcopy(reference)}
        row = prepare_claim_pair(payload)
        for index, verdict in enumerate(CLAIM_OPTIONS):
            probabilities = [0.1, 0.1, 0.1]
            probabilities[index] = 0.8
            result = present_result(row, {"option_ids": CLAIM_OPTIONS, "probabilities": probabilities}, {"engine_revision": "a" * 40, "brain_revision": "b" * 40})
            self.assertEqual(result["verdict"], verdict)
        payload["right"]["claim"]["evidence"] = "없는 원문"
        with self.assertRaises(ValueError):
            prepare_claim_pair(payload)


class SemifMetadataTests(unittest.TestCase):
    def test_gpu_identity_is_not_reported_as_cpu(self):
        from jev_server import prepare_claim_pair
        ref = {"message": {"id": "a", "text": "yes"}, "claim": {"evidence": "yes", "subject": None, "predicate": "exist", "object": None, "polarity": "positive", "qualifiers": []}}
        row = prepare_claim_pair({"version": "claim-pair-v1", "left": ref, "right": ref})
        manifest = {"engine": "TheoLeeCJ/SemIf", "device": "cuda", "engine_revision": "a" * 40, "brain_revision": "b" * 40}
        result = present_result(row, {"option_ids": ["contradiction", "compatible", "unknown"], "probabilities": [0.8, 0.1, 0.1]}, manifest)
        self.assertTrue(result["model"].startswith("TheoLeeCJ/SemIf@"))


class ClaimBatchTests(unittest.TestCase):
    def engine(self):
        import threading
        from jev_server import JevEngine
        engine = JevEngine.__new__(JevEngine)
        engine.manifest = {"device": "cpu", "engine_revision": "a" * 40, "brain_revision": "b" * 40}
        engine.model, engine.tokenizer, engine.metadata, engine.max_tokens = None, None, {}, 4096
        engine.lock, engine.pending = threading.Lock(), threading.BoundedSemaphore(8)
        engine.scorer = lambda *_args, **_kwargs: {"option_ids": ["contradiction", "compatible", "unknown"], "probabilities": [0.1, 0.8, 0.1]}
        return engine

    def payload(self, size):
        ref = {"message": {"id": "a", "text": "yes"}, "claim": {"evidence": "yes", "subject": None, "predicate": "exist", "object": None, "polarity": "positive", "qualifiers": []}}
        return {"version": "claim-pairs-v1", "pairs": [{"left": ref, "right": ref} for _ in range(size)]}

    def test_cpu_batch_contract_and_size_validation(self):
        engine = self.engine()
        for size in (1, 2, 4):
            result = engine.decide_batch(self.payload(size))
            self.assertEqual(len(result["results"]), size)
            self.assertTrue(all(r["verdict"] == "compatible" for r in result["results"]))
        for size in (0, 5):
            with self.assertRaises(ValueError):
                engine.decide_batch(self.payload(size))
        self.assertFalse(engine.lock.locked())

    def test_failed_batch_releases_lock_and_queue(self):
        engine = self.engine()
        engine.scorer = lambda *_args, **_kwargs: (_ for _ in ()).throw(ValueError("bad"))
        with self.assertRaises(ValueError):
            engine.decide_batch(self.payload(2))
        self.assertFalse(engine.lock.locked())
        self.assertTrue(all(engine.pending.acquire(blocking=False) for _ in range(8)))


if __name__ == "__main__":
    unittest.main()
