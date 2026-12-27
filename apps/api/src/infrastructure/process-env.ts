function findProcessEnvKey(name: string): string {
  const lower = name.toLowerCase();
  return (
    Object.keys(process.env).find((key) => key.toLowerCase() === lower) ?? name
  );
}

export function pickSystemEnv(): Record<string, string> {
  const result: Record<string, string> = {};
  for (const key of [
    'PATH',
    'HOME',
    'USERPROFILE',
    'SystemRoot',
    'WINDIR',
    'TEMP',
    'TMP',
    'ComSpec',
  ]) {
    const envKey = findProcessEnvKey(key);
    const value = process.env[envKey];
    if (value) {
      result[envKey] = value;
    }
  }
  return result;
}
