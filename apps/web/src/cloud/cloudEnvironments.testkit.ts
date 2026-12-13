import type { CloudEnvironment, CloudEnvironmentsSnapshot } from "@specweave-studio/contracts";

/** Shared fixtures for the cloud environment web tests (1648). */
export const ENV: CloudEnvironment = {
  id: "env-abc123",
  label: "build-box",
  provider: "hetzner",
  sizeId: "cpx22",
  location: "hel1",
  state: "running",
  detail: null,
  route: "connect",
  serverId: 42,
  snapshotId: null,
  environmentId: "vm-env",
  fleetMachineId: "fleet-vm",
  slotHeld: true,
  autoSleep: true,
  idleSleepMinutes: 30,
  createdAt: "2026-12-05T10:00:00.000Z",
  updatedAt: "2026-12-05T10:00:00.000Z",
  lastActiveAt: null,
  cost: {
    currency: "EUR",
    hourlyNet: 0.0128,
    monthlyNet: 7.99,
    ipv4MonthlyNet: 0.5,
    snapshotGb: 3.2,
    snapshotMonthlyNet: 0.0458,
  },
};

export const SNAPSHOT: CloudEnvironmentsSnapshot = {
  provider: "hetzner",
  tokenStored: true,
  brokerAddress: "https://m5.example.connect",
  serverCanLink: false,
  pendingUnlinks: 0,
  environments: [ENV],
};
