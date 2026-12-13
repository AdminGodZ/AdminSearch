// Do not transmit digest input to suggestion or search providers, even if
// another tab changes the user's settings while the command is on screen.
export const HASH_COMMAND = /^(md5|sha-?(?:1|224|256|384|512))\s+([\s\S]+)$/iu;

export function isPrivateQuery(value: string) {
  return HASH_COMMAND.test(value.trimStart());
}
