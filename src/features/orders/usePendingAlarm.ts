import { useEffect, useRef, useState } from 'react';
import { playMergeAlarm } from './mergeAlarmSound';

/** Mientras sigan pendientes, la alarma vuelve a sonar y el aviso a abrirse cada 5 minutos. */
const REPEAT_MS = 5 * 60_000;

/**
 * Alarma que insiste mientras haya pedidos pendientes: suena y abre el aviso cuando aparece uno
 * nuevo, y se repite hasta que no quede ninguno. Cerrar el aviso solo lo calla hasta la próxima vuelta.
 */
export function usePendingAlarm(ids: string[]) {
  const [open, setOpen] = useState(false);
  const previous = useRef<string[]>([]);
  const key = ids.join(',');
  const hasPending = ids.length > 0;

  useEffect(() => {
    const current = key === '' ? [] : key.split(',');
    const hasNew = current.some((id) => !previous.current.includes(id));
    previous.current = current;
    if (current.length === 0) {
      setOpen(false);
    } else if (hasNew) {
      setOpen(true);
      playMergeAlarm();
    }
  }, [key]);

  useEffect(() => {
    if (!hasPending) return undefined;
    const timer = window.setInterval(() => {
      setOpen(true);
      playMergeAlarm();
    }, REPEAT_MS);
    return () => window.clearInterval(timer);
  }, [hasPending]);

  return { open, setOpen };
}
