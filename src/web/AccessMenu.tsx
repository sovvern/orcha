import type { OrchaClient, Snapshot } from "../shared/contract";

export function AccessMenu({ client }: { snapshot: Snapshot; client: OrchaClient }) {
  return <button type="button" className="quiet" onClick={() => void client.signOut()}>Sign out</button>;
}
