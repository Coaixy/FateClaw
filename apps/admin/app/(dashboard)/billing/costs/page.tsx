'use client';
import { useEffect, useState } from 'react';
import { DeepSeekEstimate } from '@/components/billing/deepseek-estimate';
import { adminRequest } from '@/lib/admin-api';

export default function Costs() {
  const [amount, setAmount] = useState<number | null>(null);
  useEffect(() => {
    let current = true;
    void adminRequest<{ amount: number | null }>(
      '/api/admin/provider-costs/estimate',
    )
      .then((data) => {
        if (current) setAmount(data.amount);
      })
      .catch(() => {
        if (current) setAmount(null);
      });
    return () => {
      current = false;
    };
  }, []);
  return <DeepSeekEstimate amount={amount} />;
}
