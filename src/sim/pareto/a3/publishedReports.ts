/** Pins for multi-file experiments. The source and its measurements must
 * be the same publication, including any versioned release archive. */
const lab =
  "https://github.com/ash934141435/vllm-ascend-performance-lab/blob/d1dc8a306f2770cb671d5bee7a19f5de4b7b5009/";
const spark =
  "https://github.com/52Xayah/vllm-ascend-serving-lab/blob/72c15715c1de46343e688f911ad77b7eab429a4e/docs/experiments/2026-11-23-dspark-a3/";
const matrix = "https://github.com/yanceng305-collab/vllm-ascend-model-performance-control/";
const decode =
  "https://github.com/Nmhckk/inference-framework-notes/blob/ab80a1baf6006ebc876f9c7e91150b865b0237ef/experiments/comparison/2026-10-21-qwen35-";
export const publishedReports = {
  "qwen35-paper": {
    url: decode + "paper-slo/README.md",
    sha256: "d8d9569a857a5140b738b6f111596cfa150d2cd53e028fca7c5db1a3329f2902",
    attachment: {
      url: decode + "paper-slo/qwen35-paper-slo-evidence.tar.gz",
      sha256: "81afd83c4cb5846033affae3fed82ffadb6976e24cfc93b34708e6c2fc55acbb",
    },
  },
  "qwen35-sglang": {
    url: decode + "three-framework/README.md",
    sha256: "a05a405d38eba53f8ac08db340df10b33eb209671e5f49c8f087b1e5b4fef835",
    attachment: {
      url: decode + "three-framework/sglang-qwen35-evidence.tar.gz",
      sha256: "e2a9437c465ecaeb17704200811bccd4a9676493d8e6adbab94186ab7e8f479e",
    },
  },
  "zstep-207": {
    url: "https://github.com/EeroEternal/zstep/blob/0a7b37fb4acf879975ef6d32ff55afe92b4d09f3/docs/27-ascend-910c-qwen38-flash-next-benchmark.md",
    sha256: "406eff137e5cae454c6532028d6bf8e49093365f750a173c3c5636132a513767",
    attachment: {
      url: "https://github.com/EeroEternal/zstep/blob/0a7b37fb4acf879975ef6d32ff55afe92b4d09f3/docs/benchmarks/ascend_910c_qwen38_flash_next_20261208.json",
      sha256: "bcd760fae80df84812b385adaf2e84e4eb309cfcb06617e8f12470f863b8a190",
    },
  },
  "dspark-a3": {
    url: spark + "README.md",
    sha256: "32de0265f1e83b311b02b7214ce568c026d0405218cf11869d892569ded06aa0",
    attachment: {
      url: spark + "trials-rounded.csv",
      sha256: "810929ed8c40a5aed3a774e3ebe08103baa126219b5085666eb67ebd066f27ce",
    },
  },
  "glm52-baseline": {
    url: "https://github.com/yanceng305-collab/vllm-ascend-model-performance-control/blob/bd32daf9cf1d8671d79df998740b15b11352a317/docs/vllm-ascend-performance/models/glm-5.2-w8a8/results/CORRECTION-SUPPLEMENT-BASELINE-EVIDENCE-run-20260902-140958.md",
    sha256: "7cc0d79ab60183d42f60b4757a53fc7a89d8ec1da920b2a5208fe3c2d2f7a2de",
    attachment: {
      url: "https://github.com/yanceng305-collab/vllm-ascend-model-performance-control/releases/download/evidence-test-glm52-run-20260902-140958/GLM52-W8A8-BASELINE-EVIDENCE-run-20260902-140958.tar.gz",
      sha256: "8818e4ffaf88a23989c36f0a17376843f8078adc522a32bddf682aed401816d2",
    },
  },
  "glm52-matrix": {
    url:
      matrix +
      "blob/bd32daf9cf1d8671d79df998740b15b11352a317/docs/vllm-ascend-performance/models/glm-5.2-w8a8/results/CANDIDATE-RESULT-INPUT-GLM52-W8A8-FULL-MATRIX-20260907.json",
    sha256: "3157dc7b2f7cac0f94f3d522b6a68adbfaeaf44c8c475ce183e6b10e210705de",
    attachment: {
      url: matrix + "releases/download/glm52-od-profile-full-matrix-20260903/fullmatrix-evidence.tar.gz",
      sha256: "01eb1b5f7163fe52956483fae2316851e4fcdaaa064c43301af3c69deb94ee03",
    },
  },
  "qwen36-serving": {
    url: lab + "README.md",
    sha256: "95653965bbfabebbc3f292f67bb007b616f4a859878fb42950968f3e07b4ce60",
    attachment: {
      url: lab + "results/stage1_serving/valid_results.csv",
      sha256: "04d7b9e801a333394116ce1ac064522b3279dcfb9609868f34695d153aa8dc2f",
    },
  },
} as const;

/** Separate measurements outside the serving validation matrix. Keep them out
 * of the validation matrix, even when a deployment or PID is shared. */
export const profileEvidence = {
  baseline: {
    url: "https://github.com/yanceng305-collab/vllm-ascend-model-performance-control/blob/bd32daf9cf1d8671d79df998740b15b11352a317/docs/vllm-ascend-performance/models/glm-5.2-w8a8/BASELINE.md",
    sha256: "4ebfa61ad39343c4561c7855a4ed090ec467280151efb092e83b895c85047714",
  },
  eager: {
    url: spark + "profile-summary.csv",
    sha256: "aa6b808e2a27115bf234867301ee495421cbd9926200654629b666eba8650cc9",
    input: 11,
    output: 32,
    kernels: 14738,
    attentionCalls: 1152,
    kernelMs: 300.68,
    spanMs: 1383.41,
  },
  pilot: {
    url: matrix + "releases/download/glm52-od-64k-followup-20260903/final-evidence-64k.tar.gz",
    sha256: "15bb96cd7408c9761656df56861471688a082b0d8d9c011b17e3bd94b4543fa5",
    prompt: 65536,
    output: 1024,
    requests: 256,
    concurrency: 64,
    seconds: 9676.4,
    capacity: "Maximum concurrency for 67,000 tokens per request: 1.37x",
  },
  acceptance: {
    url:
      matrix +
      "blob/bd32daf9cf1d8671d79df998740b15b11352a317/docs/vllm-ascend-performance/models/glm-5.2-w8a8/results/FORMAL-ACCEPTANCE-GLM52-W8A8-PROFILE-CANDIDATE-FULL-MATRIX-20260908.md",
    sha256: "711aecaec86484fed6fa54d845fd349de396d9c494313a3c8f5051046113a42e",
  },
} as const;
