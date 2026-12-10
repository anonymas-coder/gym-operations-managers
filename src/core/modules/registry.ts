import type { IndustryType } from '../types/database';
import type { IndustryModuleDefinition } from '../types/platform';

const industryRegistry = new Map<IndustryType, IndustryModuleDefinition>();

export function registerIndustryModule(definition: IndustryModuleDefinition): void {
  industryRegistry.set(definition.id, definition);
}

export function getIndustryModule(
  industry: IndustryType
): IndustryModuleDefinition | null {
  return industryRegistry.get(industry) ?? null;
}

export function listRegisteredModules(): IndustryModuleDefinition[] {
  return Array.from(industryRegistry.values());
}

export function listFutureIndustryPlaceholders(): Array<{
  id: Exclude<IndustryType, 'gym'>;
  name: string;
  description: string;
}> {
  return [
    {
      id: 'restaurant',
      name: 'Restaurant Management',
      description: 'Table service, kitchen queues, inventory, and POS billing.',
    },
    {
      id: 'retail',
      name: 'Retail Operations',
      description: 'SKU catalog, stock ledgers, supplier orders, and checkout.',
    },
    {
      id: 'school',
      name: 'School Administration',
      description: 'Student enrollment, fee schedules, attendance, and faculty.',
    },
    {
      id: 'mess',
      name: 'Mess & Meal Plans',
      description: 'Daily meal counts, subscription passes, and vendor procurement.',
    },
    {
      id: 'hostel',
      name: 'Hostel & Co-Living',
      description: 'Bed allocation, monthly rent invoicing, and resident logs.',
    },
  ];
}
