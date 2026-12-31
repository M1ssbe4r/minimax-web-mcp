/** Coordinates a device login across MCP requests without exposing OAuth tokens. */
export class LoginCoordinator {
  constructor(auth, region, now = Date.now) {
    this.auth = auth;
    this.region = region;
    this.now = now;
    this.inFlight = undefined;
    this.prompt = undefined;
    this.lastFailure = undefined;
  }

  async status() {
    if (this.inFlight) {
      if (!this.prompt) return { status: 'starting', region: this.region };
      return { status: 'pending', region: this.region, verificationUrl: this.prompt.verificationUrl,
        userCode: this.prompt.userCode, expiresInSec: Math.max(0, Math.ceil((this.prompt.expiresAt - this.now()) / 1000)) };
    }
    const current = await this.auth.getStatus();
    if (current.status === 'authenticated') return { status: 'authenticated', region: this.region };
    if (this.lastFailure) return { status: 'failed', region: this.region, message: this.lastFailure };
    return { status: current.status, region: this.region };
  }

  start() {
    if (this.inFlight) return this.inFlight.ready;
    const flight = {};
    this.inFlight = flight;
    flight.ready = this.begin(flight);
    return flight.ready;
  }

  async begin(flight) {
    try {
      const current = await this.auth.getStatus();
      if (current.status === 'authenticated') {
        this.inFlight = undefined;
        return { status: 'authenticated', region: this.region };
      }
      this.lastFailure = undefined;
      return await new Promise((resolve) => {
        let ready = false;
        const complete = (value) => { if (!ready) { ready = true; resolve(value); } };
        const login = this.auth.login({ onDeviceAuthorization: (prompt) => {
          if (this.inFlight !== flight) return;
          this.prompt = { verificationUrl: prompt.verificationUriComplete || prompt.verificationUri,
            userCode: prompt.userCode, expiresAt: this.now() + prompt.expiresInSec * 1000 };
          complete({ status: 'pending', region: this.region, verificationUrl: this.prompt.verificationUrl,
            userCode: this.prompt.userCode, expiresInSec: prompt.expiresInSec });
        } });
        Promise.resolve(login).then(() => {
          if (this.inFlight === flight) { this.prompt = undefined; this.inFlight = undefined; }
          complete({ status: 'authenticated', region: this.region });
        }, () => {
          if (this.inFlight === flight) { this.prompt = undefined; this.inFlight = undefined; this.lastFailure = 'Login failed or expired. Start a new login.'; }
          complete({ status: 'failed', region: this.region, message: 'Login failed or expired. Start a new login.' });
        });
      });
    } catch {
      if (this.inFlight === flight) { this.inFlight = undefined; this.prompt = undefined; this.lastFailure = 'Could not start login. Check the server logs and try again.'; }
      return { status: 'failed', region: this.region, message: this.lastFailure };
    }
  }
}
