// Stands in for curl-impersonate: answers from its input instead of the
// network. The path of the requested URL picks the behavior.
import { readFileSync } from "node:fs";

const config = readFileSync(0, "utf8");
const path = new URL(/^url = "(.*)"$/mu.exec(config)[1]).pathname;
const write = (text) =>
  new Promise((resolve) => process.stdout.write(text, resolve));
const head = "HTTP/3 200 \r\ncontent-type: text/html; charset=utf-8\r\n";

if (path === "/echo") {
  await write(
    `${head}\r\n${JSON.stringify({ args: process.argv.slice(2), config, env: Object.keys(process.env) })}`,
  );
} else if (path === "/cookies") {
  await write(
    `HTTP/3 103 \r\nlink: </a.css>\r\n\r\n${head}set-cookie: a=1; Path=/\r\nset-cookie: b=2; Path=/\r\n\r\nGrüezi`,
  );
} else if (path === "/redirect") {
  await write("HTTP/3 302 \r\nlocation: /echo\r\n\r\n");
} else if (path === "/held-open") {
  // The marker arrives in two pieces and the page never ends by itself.
  await write(`${head}\r\n<li>result</li><ol id="b_con`);
  await new Promise((resolve) => setTimeout(resolve, 50));
  await write('text"><p>later</p>');
  setInterval(() => undefined, 1_000);
} else if (path === "/silent") {
  setInterval(() => undefined, 1_000);
} else if (path === "/huge") {
  await write(`${head}\r\n${"x".repeat(5 * 1024 * 1024)}`);
} else {
  process.exit(28);
}
