import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { Button, FormDialog, SearchBar } from '../../../components/ui';
import type { GymMemberRecord, TrainerRecord } from '../../../core/types/database';

interface AssignMembersDialogProps {
  isOpen: boolean;
  onClose: () => void;
  trainer: TrainerRecord | null;
  availableMembers: GymMemberRecord[];
  onAssign: (trainerId: string, memberIds: string[]) => Promise<boolean>;
}

export function AssignMembersDialog({
  isOpen,
  onClose,
  trainer,
  availableMembers,
  onAssign,
}: AssignMembersDialogProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMemberIds, setSelectedMemberIds] = useState<Set<string>>(new Set());
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setSelectedMemberIds(new Set());
      setSearchQuery('');
    }
  }, [isOpen]);

  const filteredMembers = availableMembers.filter(
    (m) =>
      m.full_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (m.member_code && m.member_code.toLowerCase().includes(searchQuery.toLowerCase())) ||
      m.phone.includes(searchQuery)
  );

  const toggleMember = (id: string) => {
    setSelectedMemberIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const selectAll = () => {
    setSelectedMemberIds(new Set(filteredMembers.map((m) => m.id)));
  };

  const deselectAll = () => {
    setSelectedMemberIds(new Set());
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trainer || selectedMemberIds.size === 0) return;

    try {
      setIsSubmitting(true);
      const success = await onAssign(trainer.id, Array.from(selectedMemberIds));
      if (success) {
        onClose();
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <FormDialog
      isOpen={isOpen}
      onClose={onClose}
      onSubmit={handleSubmit}
      title={`Assign Members to ${trainer?.full_name || 'Trainer'}`}
      description={`Select one or more active gym members to add to ${
        trainer?.full_name || 'this trainer'
      }'s coaching roster.`}
      submitLabel={`Assign ${selectedMemberIds.size} Member${selectedMemberIds.size === 1 ? '' : 's'}`}
      isSubmitting={isSubmitting}
    >
      <div className="space-y-3">
        {trainer && (
          <div className="p-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex justify-between items-center text-xs rounded-lg">
            <div>
              <span className="text-slate-500">Trainer Specialization:</span>{' '}
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {trainer.specialization || 'General Fitness'}
              </span>
            </div>
            <div className="text-slate-500">
              Selected:{' '}
              <span className="font-mono-data font-semibold text-indigo-600 dark:text-indigo-400">
                {selectedMemberIds.size}
              </span>
            </div>
          </div>
        )}

        <div className="flex items-center gap-2">
          <div className="flex-1">
            <SearchBar
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="Search active members by name, ID, or phone..."
            />
          </div>
          {filteredMembers.length > 0 && (
            <div className="flex gap-1.5 shrink-0">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={selectAll}
              >
                Select All
              </Button>
              {selectedMemberIds.size > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={deselectAll}
                >
                  Clear
                </Button>
              )}
            </div>
          )}
        </div>

        {/* Members List */}
        <div className="max-h-64 overflow-y-auto border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800 rounded-lg">
          {filteredMembers.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              {availableMembers.length === 0
                ? 'All active gym members are already assigned to this trainer.'
                : 'No matching active members found for this query.'}
            </div>
          ) : (
            filteredMembers.map((member) => {
              const isSelected = selectedMemberIds.has(member.id);
              return (
                <div
                  key={member.id}
                  onClick={() => toggleMember(member.id)}
                  className={`p-2.5 flex items-center justify-between cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-indigo-50/70 dark:bg-indigo-950/40'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div
                      className={`h-4 w-4 rounded-md border flex items-center justify-center transition-colors ${
                        isSelected
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800'
                      }`}
                    >
                      {isSelected && <Check className="h-3 w-3 stroke-[3]" />}
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {member.full_name}
                      </p>
                      <p className="text-[11px] text-slate-500 font-mono-data">
                        {member.member_code || 'No ID'} • {member.phone}
                      </p>
                    </div>
                  </div>
                  <span className="text-[10px] uppercase font-semibold px-1.5 py-0.5 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 rounded">
                    Active
                  </span>
                </div>
              );
            })
          )}
        </div>
      </div>
    </FormDialog>
  );
}
