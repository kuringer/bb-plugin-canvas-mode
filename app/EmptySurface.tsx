// What an empty canvas or folder says.
export function EmptySurface({ folder }: { folder: boolean }) {
  return (
    <div className="p-empty">
      <h2>{folder ? "The folder is empty" : "The canvas is empty"}</h2>
      <p>{folder ? "Drag cards into it, or tell the agent below what to make here." : "Tell the agent below what to make. Double-click the canvas to add a note."}</p>
    </div>
  );
}
