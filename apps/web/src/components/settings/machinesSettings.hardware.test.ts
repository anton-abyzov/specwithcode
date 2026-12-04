import type {
  OrchestratorMcpMachineHardware,
  OrchestratorMcpMachineLoad,
} from "@specweave-studio/contracts/studioFleet";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { englishPhrase, loadLocaleCatalogs, SUPPORTED_LOCALES } from "../../i18n";
import { translatePhrase } from "../../i18n/phrases";
import {
  formatMachineHardware,
  formatMachineLoad,
  type MachineTextTranslator,
} from "./machinesSettings.logic";

const formatLocaleTemplate = (
  locale: string,
  text: string,
  values?: Record<string, string | number>,
) =>
  translatePhrase(locale as "de" | "fr", text).replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = values?.[key];
    if (value === undefined) return match;
    return typeof value === "number" ? value.toLocaleString(locale) : value;
  });

const enTx: MachineTextTranslator = (text, values) => englishPhrase(text, values);
const deTx: MachineTextTranslator = (text, values) => formatLocaleTemplate("de", text, values);
const frTx: MachineTextTranslator = (text, values) => formatLocaleTemplate("fr", text, values);

// Languages other than English load on demand; have them all ready for these checks.
beforeAll(() => Promise.all(SUPPORTED_LOCALES.map(loadLocaleCatalogs)));

describe("formatMachineHardware", () => {
  it("formats cpuModel, cores, and rounded memory for a workstation", () => {
    const hardware: OrchestratorMcpMachineHardware = {
      cpuCores: 16,
      memoryGiB: 64,
      arch: "arm64",
      cpuModel: "Apple M5 Max",
      machineKind: "laptop",
      observedAt: "2026-12-03T12:00:00.000Z",
    };
    expect(formatMachineHardware(hardware, enTx)).toBe("Apple M5 Max · 16 cores · 64 GB RAM");
    expect(formatMachineHardware(hardware, deTx)).toBe("Apple M5 Max · 16 Kerne · 64 GB RAM");
  });

  it("omits cpuModel cleanly when absent and formats small memory with one decimal", () => {
    const hardware: OrchestratorMcpMachineHardware = {
      cpuCores: 4,
      memoryGiB: 7.5,
      arch: "x64",
      observedAt: "2026-12-03T12:00:00.000Z",
    };
    expect(formatMachineHardware(hardware, enTx)).toBe("4 cores · 7.5 GB RAM");
  });

  it("returns null for older or unprobed machines without hardware", () => {
    expect(formatMachineHardware(undefined, enTx)).toBeNull();
  });
});

describe("formatMachineLoad", () => {
  it("formats busy status with reasons and without reasons", () => {
    const busyWithReasons: OrchestratorMcpMachineLoad = {
      observedAt: "2026-12-03T12:00:00.000Z",
      activeRuns: 4,
      memoryAvailableGiB: 1.5,
      busy: true,
      busyReasons: ["low memory (1.5 GB free)", "4/4 active runs"],
    };
    expect(formatMachineLoad(busyWithReasons, enTx)).toEqual({
      busy: true,
      text: "Busy: low memory (1.5 GB free), 4/4 active runs",
    });

    const busyNoReasons: OrchestratorMcpMachineLoad = {
      observedAt: "2026-12-03T12:00:00.000Z",
      activeRuns: 0,
      busy: true,
      busyReasons: [],
    };
    expect(formatMachineLoad(busyNoReasons, enTx)).toEqual({
      busy: true,
      text: "Busy",
    });
  });

  it("formats non-busy active runs and idle states with or without free memory", () => {
    const activeWithMem: OrchestratorMcpMachineLoad = {
      observedAt: "2026-12-03T12:00:00.000Z",
      activeRuns: 2,
      memoryAvailableGiB: 42.3,
      busy: false,
      busyReasons: [],
    };
    expect(formatMachineLoad(activeWithMem, enTx)).toEqual({
      busy: false,
      text: "2 running · 42 GB free",
    });

    const activeNoMem: OrchestratorMcpMachineLoad = {
      observedAt: "2026-12-03T12:00:00.000Z",
      activeRuns: 1,
      busy: false,
      busyReasons: [],
    };
    expect(formatMachineLoad(activeNoMem, enTx)).toEqual({
      busy: false,
      text: "1 running",
    });

    const idleWithMem: OrchestratorMcpMachineLoad = {
      observedAt: "2026-12-03T12:00:00.000Z",
      activeRuns: 0,
      memoryAvailableGiB: 8.4,
      busy: false,
      busyReasons: [],
    };
    expect(formatMachineLoad(idleWithMem, enTx)).toEqual({
      busy: false,
      text: "Idle · 8.4 GB free",
    });

    const idleNoMem: OrchestratorMcpMachineLoad = {
      observedAt: "2026-12-03T12:00:00.000Z",
      activeRuns: 0,
      busy: false,
      busyReasons: [],
    };
    expect(formatMachineLoad(idleNoMem, enTx)).toEqual({
      busy: false,
      text: "No active runs",
    });
    expect(formatMachineLoad(idleNoMem, frTx)).toEqual({
      busy: false,
      text: "Disponible",
    });
  });

  it("localizes canonical busy reasons and uses locale-native decimal formatting", () => {
    const hardware: OrchestratorMcpMachineHardware = {
      cpuCores: 4,
      memoryGiB: 7.5,
      arch: "x64",
      observedAt: "2026-12-03T12:00:00.000Z",
    };
    expect(formatMachineHardware(hardware, frTx)).toBe("4 cœurs · 7,5 Go de RAM");

    const busyAll: OrchestratorMcpMachineLoad = {
      observedAt: "2026-12-03T12:00:00.000Z",
      activeRuns: 6,
      memoryAvailableGiB: 1.5,
      diskFreeGiB: 3.2,
      load5mPerCore: 1.25,
      busy: true,
      busyReasons: [
        "low disk (3.2 GB free)",
        "low memory (1.5 GB free)",
        "high CPU load (1.25/core)",
        "6/6 active runs",
      ],
    };
    expect(formatMachineLoad(busyAll, frTx)).toEqual({
      busy: true,
      text: "Occupée : espace disque faible (3,2 Go libres), mémoire faible (1,5 Go libres), charge CPU élevée (1,25/cœur), 6/6 exécutions actives",
    });

    const idleWithMem: OrchestratorMcpMachineLoad = {
      observedAt: "2026-12-03T12:00:00.000Z",
      activeRuns: 0,
      memoryAvailableGiB: 8.4,
      busy: false,
      busyReasons: [],
    };
    expect(formatMachineLoad(idleWithMem, frTx)).toEqual({
      busy: false,
      text: "Disponible · 8,4 Go libres",
    });
  });

  it("returns null when live load is absent (offline or older peer)", () => {
    expect(formatMachineLoad(undefined, enTx)).toBeNull();
  });
});
