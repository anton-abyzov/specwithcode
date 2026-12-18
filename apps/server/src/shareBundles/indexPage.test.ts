import { expect, it } from "vite-plus/test";
import { indexPage, startPage } from "./indexPage.ts";

it.each(["index.html", "INDEX.HTML"])("leaves an existing %s untouched", (path) => {
  const entries = [{ path, size: 12 }];
  expect(indexPage("Title", entries)).toBeNull();
  expect(startPage(entries)).toBe(path);
});
it("groups by folder and escapes text separately from relative links", () => {
  const html = indexPage('<A & "B">', [
    { path: "docs/index.html", size: 2 },
    { path: 'a b/é/#<&"%.txt', size: 1012 },
  ])!;
  expect(html).toContain("<title>&lt;A &amp; &quot;B&quot;&gt;</title>");
  expect(html).toContain("<h2>a b/é/</h2>");
  expect(html).toContain('href="./a%20b/%C3%A9/%23%3C%26%22%25.txt">#&lt;&amp;&quot;%.txt</a>');
  expect(html).toContain("1,012 bytes");
  expect(html).toContain('href="./docs/index.html"');
  expect(html).not.toContain("<script");
});
