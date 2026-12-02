import { verifyPassword } from "../security.ts";

/**
 * The check of the administrator password.
 *
 * The contract is asynchronous because the check does not always happen in the
 * process that receives the request: a Cloudflare Worker moves it to a
 * Durable Object, which has its own CPU budget.
 */
export interface PasswordVerifier {
  verify(password: string, hash: string): Promise<boolean>;
}

/**
 * The check of a runtime with CPU to spare: the hash is verified right here.
 */
export class LocalPasswordVerifier implements PasswordVerifier {
  async verify(password: string, hash: string): Promise<boolean> {
    return verifyPassword(password, hash);
  }
}
