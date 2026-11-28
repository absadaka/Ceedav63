import { scrypt, randomBytes, timingSafeEqual } from "node:crypto";

export function hashPassword(password: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const salt = randomBytes(16).toString("hex");
    scrypt(password, salt, 64, (error, key) => error ? reject(error) : resolve(`${salt}:${key.toString("hex")}`));
  });
}
export function verifyPassword(password: string, stored: string): Promise<boolean> {
  return new Promise(resolve => {
    const [salt, hash] = stored.split(":");
    if (!salt || !hash) { resolve(false); return; }
    scrypt(password, salt, 64, (error, key) => {
      try { resolve(!error && timingSafeEqual(Buffer.from(hash, "hex"), key)); }
      catch { resolve(false); }
    });
  });
}
