import { useCallback, useState } from "react";
import ConfirmDialog from "../components/ConfirmDialog";

// In-app confirm dialog (instead of the browser's window.confirm).
//   const [confirm, confirmDialog] = useConfirm();
//   if (!(await confirm({ title: "Remove this photo?", confirmText: "Remove", danger: true }))) return;
//   ...and render {confirmDialog} somewhere in the component.
export default function useConfirm() {
  const [state, setState] = useState(null); // { title, message, confirmText, cancelText, danger, resolve }
  const confirm = useCallback(
    (opts) => new Promise((resolve) => setState({ cancelText: "Cancel", confirmText: "OK", ...opts, resolve })),
    []
  );
  const close = useCallback((answer) => {
    setState((s) => {
      s?.resolve(answer);
      return null;
    });
  }, []);
  const dialog = state ? <ConfirmDialog {...state} onAnswer={close} /> : null;
  return [confirm, dialog];
}
