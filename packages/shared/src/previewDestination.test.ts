import { describe, expect, it } from "vite-plus/test";

import {
  isBlockedPreviewAddress,
  isBlockedPreviewHost,
  isBlockedPreviewUrl,
} from "./previewDestination.ts";

describe("isBlockedPreviewAddress", () => {
  it.each([
    "169.254.0.0",
    "169.254.169.254",
    "169.254.170.2",
    "169.254.255.255",
    "100.100.100.200",
    "168.63.129.16",
    "192.0.0.192",
    "fe80::1",
    "fe80::1%en0",
    "[fe80::1]",
    "febf:ffff::1",
    "fd00:ec2::254",
    "[fd00:ec2::254]",
    "fd00:0ec2:0:0:0:0:0:254",
    "fd00:ec2::23",
    "fd20:ce::254",
    "fd00:c1::a9fe:a9fe",
    // IPv4-mapped, IPv4-compatible and IPv4-translated forms.
    "::ffff:169.254.169.254",
    "::ffff:a9fe:a9fe",
    "[::ffff:a9fe:a9fe]",
    "0:0:0:0:0:ffff:a9fe:a9fe",
    "::a9fe:a9fe",
    "::169.254.169.254",
    "::ffff:0:a9fe:a9fe",
    "::ffff:6464:64c8",
    // NAT64, well-known and local-use prefixes.
    "64:ff9b::a9fe:a9fe",
    "64:ff9b::169.254.169.254",
    "64:ff9b:1::a9fe:a9fe",
    // 6to4.
    "2002:a9fe:a9fe::1",
    // Teredo, as server and as (inverted) client.
    "2001:0:a9fe:a9fe::1",
    "2001:0:4136:e378:8000:63bf:5601:5601",
  ])("refuses %s", (address) => {
    expect(isBlockedPreviewAddress(address)).toBe(true);
  });

  it.each([
    "127.0.0.1",
    "127.1.2.3",
    "0.0.0.0",
    "10.0.0.1",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.10",
    "100.64.0.1",
    "100.100.100.100",
    "100.127.255.255",
    "169.253.255.255",
    "169.255.0.1",
    "192.0.0.191",
    "8.8.8.8",
    "::1",
    "[::1]",
    "::",
    "::ffff:127.0.0.1",
    "::ffff:c0a8:10a",
    "fd00::1",
    "fd00:ec2::253",
    "fd12:3456:789a::1",
    "fc00::1",
    "fec0::1",
    "2606:4700::1111",
    "64:ff9b::808:808",
    "2002:c0a8:101::1",
    // Not addresses at all.
    "localhost",
    "example.com",
    "",
    "169.254.1",
    "1:2:3:4:5:6:7:8:9",
    "1::2::3",
  ])("allows %s", (address) => {
    expect(isBlockedPreviewAddress(address)).toBe(false);
  });
});

describe("isBlockedPreviewHost", () => {
  it.each(["metadata.google.internal", "METADATA.google.internal.", "169.254.169.254"])(
    "refuses %s",
    (host) => {
      expect(isBlockedPreviewHost(host)).toBe(true);
    },
  );

  it.each(["localhost", "app.localhost", "printer.local", "dev.example.com", "metadata"])(
    "allows %s",
    (host) => {
      expect(isBlockedPreviewHost(host)).toBe(false);
    },
  );
});

describe("isBlockedPreviewUrl", () => {
  // The URL parser spells each of these as 169.254.169.254 or a bracketed IPv6.
  it.each([
    "http://169.254.169.254/latest/meta-data/",
    "http://2852039166/",
    "http://0xa9fea9fe/",
    "http://0xA9.0xFE.0xA9.0xFE/",
    "http://0251.0376.0251.0376/",
    "http://169.254.43518/",
    "http://169.16689662/",
    "http://169.254.169.254./",
    "https://[::ffff:169.254.169.254]/",
    "http://[::ffff:a9fe:a9fe]:80/",
    "http://[64:ff9b::169.254.169.254]/",
    "http://[fe80::1]:8080/",
    "http://[fd00:ec2::254]/latest/",
    "http://metadata.google.internal/computeMetadata/v1/",
    "http://metadata.goog/computeMetadata/v1/",
    "ws://169.254.169.254/",
  ])("refuses %s", (url) => {
    expect(isBlockedPreviewUrl(url)).toBe(true);
  });

  it.each([
    "http://localhost:5173/",
    "http://127.0.0.1:3000/",
    "http://0.0.0.0:8080/",
    "http://[::1]:5173/",
    "http://192.168.1.20:3000/",
    "http://10.1.2.3/",
    "http://100.101.102.103:3000/",
    "http://my-mac.local:3000/",
    "http://[fd7a:115c:a1e0::1]:3000/",
    "https://example.com/",
    "ws://localhost:5173/hmr",
    "not a url",
  ])("allows %s", (url) => {
    expect(isBlockedPreviewUrl(url)).toBe(false);
  });
});
