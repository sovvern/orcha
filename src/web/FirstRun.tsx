import type { OrchaClient, SignIn } from "../shared/contract";

export function FirstRun({ signIn, client }: { signIn: SignIn | null; client: OrchaClient }) {
  return (
    <div className="blank">
      <h2>Connect to T3 Code</h2>
      {signIn ? <p>Waiting for T3 Code…</p> : <button type="button" className="button primary" onClick={() => void client.signIn("read-only")}>Connect</button>}
    </div>
  );
}
