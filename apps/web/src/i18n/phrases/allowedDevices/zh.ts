import type { PhraseCatalog } from "../../phrases";

/** Simplified Chinese: the compact Allowed list and the Hetzner setup line in Settings > Machines (1710). */
export const allowedDevicesZh: PhraseCatalog = {
  "1 device": "1 台设备",
  "{count} devices": "{count} 台设备",
  "1 Mac": "1 台 Mac",
  "{count} Macs": "{count} 台 Mac",
  "1 phone": "1 部手机",
  "{count} phones": "{count} 部手机",
  "1 tablet": "1 台平板",
  "{count} tablets": "{count} 台平板",
  "1 Linux": "1 台 Linux",
  "{count} Linux": "{count} 台 Linux",
  "1 Windows": "1 台 Windows",
  "{count} Windows": "{count} 台 Windows",
  "1 other": "1 台其他",
  "{count} other": "{count} 台其他",
  "1 iPhone": "1 部 iPhone",
  "{count} iPhones": "{count} 部 iPhone",
  "1 iPad": "1 台 iPad",
  "{count} iPads": "{count} 台 iPad",
  "1 needs a check": "1 台需要检查",
  "{count} need a check": "{count} 台需要检查",
  "Remove {device}": "移除 {device}",
  "No Hetzner token on this machine yet.": "这台机器上还没有 Hetzner 令牌。",
  "On {device}, find the code for {machine}": "在 {device} 上查找 {machine} 的代码",
  "Use the code for {machine} on the device you want to allow":
    "请输入要允许的设备上显示的 {machine} 的代码",
  "Each machine needs its own approval. Review other requests in Settings > Machines.":
    "每台机器都需要单独批准。请在“设置 > 机器”中查看其他请求。",
  "Later hides this request for {machine} across devices.":
    "选择“稍后”会在所有设备上隐藏此访问 {machine} 的请求。",
  "Hidden here only. Could not save Later on {machine}.":
    "仅在此处隐藏。无法在 {machine} 上保存“稍后”选项。",
};
