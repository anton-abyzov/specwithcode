import type { PhraseCatalog } from "../../phrases";

/** Japanese: the compact Allowed list and the Hetzner setup line in Settings > Machines (1710). */
export const allowedDevicesJa: PhraseCatalog = {
  "1 device": "1 台のデバイス",
  "{count} devices": "{count} 台のデバイス",
  "1 Mac": "Mac 1 台",
  "{count} Macs": "Mac {count} 台",
  "1 phone": "スマートフォン 1 台",
  "{count} phones": "スマートフォン {count} 台",
  "1 tablet": "タブレット 1 台",
  "{count} tablets": "タブレット {count} 台",
  "1 Linux": "Linux 1 台",
  "{count} Linux": "Linux {count} 台",
  "1 Windows": "Windows 1 台",
  "{count} Windows": "Windows {count} 台",
  "1 other": "その他 1 台",
  "{count} other": "その他 {count} 台",
  "1 iPhone": "iPhone 1 台",
  "{count} iPhones": "iPhone {count} 台",
  "1 iPad": "iPad 1 台",
  "{count} iPads": "iPad {count} 台",
  "1 needs a check": "1 台は確認が必要",
  "{count} need a check": "{count} 台は確認が必要",
  "Remove {device}": "{device} を削除",
  "No Hetzner token on this machine yet.": "このマシンにはまだ Hetzner トークンがありません。",
  "On {device}, find the code for {machine}": "{device} で {machine} 用のコードを探してください",
  "Use the code for {machine} on the device you want to allow":
    "許可するデバイスに表示された {machine} 用のコードを入力してください",
  "Each machine needs its own approval. Review other requests in Settings > Machines.":
    "マシンごとに承認が必要です。ほかのリクエストは「設定 > マシン」で確認できます。",
  "Later hides this request for {machine} across devices.":
    "「あとで」を選ぶと、すべてのデバイスで {machine} へのこのリクエストが非表示になります。",
  "Hidden here only. Could not save Later on {machine}.":
    "ここでのみ非表示にしました。{machine} に「あとで」を保存できませんでした。",
};
