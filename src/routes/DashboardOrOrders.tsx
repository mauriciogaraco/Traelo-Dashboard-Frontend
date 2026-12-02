import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useAppSelector } from '@/app/hooks';

/** Inicio: el comercial no tiene Dashboard, así que su pantalla de entrada es Pedidos. */
export function DashboardOrOrders({ dashboard }: { dashboard: ReactNode }) {
  const role = useAppSelector((state) => state.auth.user?.role);
  return role === 'COMMERCIAL' ? <Navigate to="/orders" replace /> : <>{dashboard}</>;
}
