import { createContext } from 'react';
import type { CostOwner } from '@/common/costs';

export const CostOwnerContext = createContext<CostOwner | undefined>(undefined);
