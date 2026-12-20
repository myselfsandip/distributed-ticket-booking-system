export const getEnv = (key: string, defaultValue?: string): string => {
  const value = process.env[key];
  if (value === undefined || value === "") {
    if (defaultValue === undefined) {
      throw new Error(`Environment variable ${key} is not set`);
    }
    return defaultValue;
  }
  return value;
};

export const getBoolEnv = (key: string, defaultValue = false): boolean => {
  const value = process.env[key];
  if (value === undefined || value === "") return defaultValue;
  return value === "true" || value === "1";
};

export const getNumEnv = (key: string, defaultValue: number): number => {
  const value = process.env[key];
  if (value === undefined || value === "") return defaultValue;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : defaultValue;
};
