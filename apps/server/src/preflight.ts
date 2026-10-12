// Runtime preconditions, checked before anything heavy is imported.
//
// This exists because of a specific, repeat papercut: `better-sqlite3` is a
// native module compiled against one Node ABI. Switch Node major versions and
// it throws at *import* time — before any of our code runs, so we cannot catch
// it — with a message that names NODE_MODULE_VERSION numbers and not the fix.
//
// Checking the Node version instead catches the cause rather than the symptom,
// needs no native module to be loadable, and can say what to type.
//
// Imported first in every entrypoint, for the same reason the tracing setup is:
// ordering is the whole point.

const REQUIRED_MAJOR = 22;

const major = Number(process.versions.node.split(".")[0]);

if (Number.isFinite(major) && major < REQUIRED_MAJOR) {
  console.error(
    [
      `This project needs Node ${REQUIRED_MAJOR} (.nvmrc), but this shell is on ${process.version}.`,
      "",
      "  source ~/.nvm/nvm.sh && nvm use",
      "",
      "nvm is a shell function, so it only exists in a shell that has sourced it —",
      "`nvm: command not found` means the wrong shell, not a missing install. Only",
      "the current shell is affected; a new terminal starts over unless you set a",
      "default (`nvm alias default 22`).",
      "",
      "Without this you get a NODE_MODULE_VERSION error from better-sqlite3, which",
      "is the same problem wearing a native-module costume.",
    ].join("\n"),
  );
  process.exit(1);
}
