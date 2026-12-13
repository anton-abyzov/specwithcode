import type { PhraseCatalog } from "../../phrases";

/** Russian: the compact Allowed list and the Hetzner setup line in Settings > Machines (1710). */
export const allowedDevicesRu: PhraseCatalog = {
  "1 device": "1 устройство",
  "{count} devices": "{count} устр.",
  "1 Mac": "1 Mac",
  "{count} Macs": "{count} Mac",
  "1 phone": "1 телефон",
  "{count} phones": "{count} тел.",
  "1 tablet": "1 планшет",
  "{count} tablets": "{count} планш.",
  "1 Linux": "1 Linux",
  "{count} Linux": "{count} Linux",
  "1 Windows": "1 Windows",
  "{count} Windows": "{count} Windows",
  "1 other": "1 другое",
  "{count} other": "{count} др.",
  "1 iPhone": "1 iPhone",
  "{count} iPhones": "{count} iPhone",
  "1 iPad": "1 iPad",
  "{count} iPads": "{count} iPad",
  "1 needs a check": "1 на проверку",
  "{count} need a check": "{count} на проверку",
  "Remove {device}": "Удалить {device}",
  "No Hetzner token on this machine yet.": "На этом компьютере ещё нет токена Hetzner.",
  "On {device}, find the code for {machine}": "На устройстве {device} найдите код для {machine}",
  "Use the code for {machine} on the device you want to allow":
    "Введите код для {machine} с устройства, которому хотите разрешить доступ",
  "Each machine needs its own approval. Review other requests in Settings > Machines.":
    "Для каждой машины нужно отдельное подтверждение. Другие запросы можно посмотреть в разделе «Настройки > Машины».",
  "Later hides this request for {machine} across devices.":
    "«Позже» скрывает этот запрос на доступ к {machine} на всех устройствах.",
  "Hidden here only. Could not save Later on {machine}.":
    "Запрос скрыт только здесь. Не удалось сохранить выбор «Позже» на {machine}.",
};
