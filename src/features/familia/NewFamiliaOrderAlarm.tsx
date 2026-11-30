import { useMemo } from 'react';
import { AlertTriangle, MessageCircle } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { useAppSelector } from '@/app/hooks';
import { usePendingAlarm } from '@/features/orders/usePendingAlarm';
import { useListFamiliaOrdersQuery, type FamiliaOrderDTO } from './familiaApi';
import { courierMessage, zoneText } from './familiaText';

/** Cada cuánto se revisa si entró un pedido de Familia. */
const POLL_MS = 5 * 60_000;

const STAFF_ROLES = ['OWNER', 'ADMIN', 'EMPLOYEE'];

// A quién se le manda el vale por WhatsApp (números de Cuba: prefijo 53).
const WHATSAPP_CONTACTS = [
  { name: 'Manuel Alejandro', phone: '5358202510' },
  { name: 'Mauricio', phone: '5358365388' },
];

/**
 * Alarma de pedidos Familia: cada 5 minutos revisa los pendientes y, mientras quede alguno, suena y
 * abre un diálogo para mandar el vale (el mismo texto del mensajero) por WhatsApp. Solo staff.
 */
export function NewFamiliaOrderAlarm() {
  const role = useAppSelector((state) => state.auth.user?.role);
  const isStaff = role !== undefined && STAFF_ROLES.includes(role);
  const { data } = useListFamiliaOrdersQuery(
    { status: 'PENDING', pageSize: 50 },
    { skip: !isStaff, pollingInterval: POLL_MS },
  );
  const pending = useMemo(() => data?.data ?? [], [data]);
  const { open, setOpen } = usePendingAlarm(pending.map((o) => o.id));

  if (!isStaff || pending.length === 0) return null;

  function sendVoucher(order: FamiliaOrderDTO, phone: string) {
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(courierMessage(order))}`, '_blank', 'noopener');
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full animate-pulse items-center justify-center gap-2 bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700"
      >
        <AlertTriangle className="h-4 w-4" />
        {pending.length === 1 ? '1 pedido de Familia pendiente' : `${pending.length} pedidos de Familia pendientes`}. Toca para verlos.
      </button>

      {open ? (
        <Modal title="Nuevo pedido de Familia" onClose={() => setOpen(false)} widthClassName="max-w-lg">
          <div className="space-y-4 overflow-y-auto">
            <ul className="space-y-3 text-sm text-slate-700">
              {pending.map((order) => (
                <li key={order.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="font-semibold text-slate-900">
                    Pedido Familia #{order.orderNumber} · {order.recipientName}
                  </p>
                  <p>{zoneText(order)}</p>
                  <p className="text-slate-500">{order.address}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {WHATSAPP_CONTACTS.map((contact) => (
                      <Button key={contact.phone} variant="secondary" onClick={() => sendVoucher(order, contact.phone)}>
                        <MessageCircle className="h-4 w-4" /> Enviar vale a {contact.name}
                      </Button>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
            <div className="flex justify-end">
              <Button onClick={() => setOpen(false)}>Entendido</Button>
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
