import { VERSION_REGISTRY, type VersionRegistry, versionRegistrySchema } from "./versions";

export const SIMULATED_WAVE3_REGISTRY: VersionRegistry = versionRegistrySchema.parse({
  schemaVersion: 1,
  baseline: "releases/v0.34.0",
  activeWindow: ["releases/v0.34.0", "main"],
  versions: {
    "releases/v0.34.0": {
      label: "v0.34.0",
      shortLabel: "v0.34.0",
      vllmRef: "releases/v0.34.0",
      repos: {
        "vllm-ascend": "4fdaeb39dfb50cf4b7ffa7f3c7df90d396bb0ea6",
        vllm: "62d4bc3c7e33b1b6c906e233e6af2d3506c482ca",
      },
    },
    main: {
      label: "main",
      shortLabel: "main",
      vllmRef: "main",
      repos: {
        "vllm-ascend": "d99459164dddfb6115d7ec6b07fe476a77706a92",
        vllm: "65ada0c40e18d1100deee9c3deb351326a309e82",
      },
    },
  },
  exceptions: {
    rfork: VERSION_REGISTRY.exceptions.rfork,
    "glm-5-3-flash": VERSION_REGISTRY.exceptions["glm-5-3-flash"],
    "ascend-910b3-measured": {
      ref: "ascend-910b3-measured",
      label: "Ascend 910B3 实测历史基线",
      repos: {
        "vllm-ascend": "c09d3e20b9c45c80b34ae3781440d90904a44023",
        vllm: "ced6857afa0ea7b2e3f0846a62e1394e90f15607",
      },
      protectedFiles: [
        "sources/ascend-910b3-measured-baseline.md",
        "diagrams/acl-graph-fig-910b3-u090-oom-and-tp-growth.yaml",
      ],
      allowedShas: ["c09d3e20", "ced6857a", "8d6180e2"],
    },
  },
  retired: [
    ...VERSION_REGISTRY.retired.filter(
      ({ ref }) => !["releases/v0.30.0", "releases/v0.32.0rc"].includes(ref),
    ),
    {
      ref: "releases/v0.30.0",
      versionPattern: "v0\\.30(?:\\.\\d+)?",
      repos: {
        "vllm-ascend": "c09d3e20b9c45c80b34ae3781440d90904a44023",
        vllm: "ced6857afa0ea7b2e3f0846a62e1394e90f15607",
      },
      matchShas: ["c09d3e20", "ced6857a"],
    },
    {
      ref: "releases/v0.32.0rc",
      versionPattern: "v0\\.32(?:\\.\\d+)?(?:rc\\d*)?",
      repos: {
        "vllm-ascend": "8b228fa503bc96f08cad151c90ab0c4b5b2f1dcf",
        vllm: "5df63a7203cdb9328d824a27b682e77c7b9928be",
      },
      matchShas: ["8b228fa5", "5df63a72"],
    },
  ],
});
