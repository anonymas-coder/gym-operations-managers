import { useEffect, useState, type FormEvent } from 'react';
import { Clock, LogOut, User } from 'lucide-react';
import {
  Button,
  FormDialog,
  FormSelect,
  FormTextarea,
} from '../../../components/ui';
import type { TrainerWithMeta } from '../utils/trainerCalculations';
import { formatTimeAmPm } from '../utils/attendanceCalculations';

interface TrainerCheckInDialogProps {
  isOpen: boolean;
  onClose: () => void;
  trainers: TrainerWithMeta[];
  selectedTrainerId?: string | null;
  onCheckIn: (trainerId: string, notes?: string) => Promise<boolean>;
  onCheckOut: (attendanceId: string, notes?: string) => Promise<boolean>;
}

export function TrainerCheckInDialog({
  isOpen,
  onClose,
  trainers,
  selectedTrainerId,
  onCheckIn,
  onCheckOut,
}: TrainerCheckInDialogProps) {
  const [trainerId, setTrainerId] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const selectedTrainer = trainers.find((t) => t.id === trainerId);
  const activeSession = selectedTrainer?.todaySession;
  const isAlreadyOnFloor = selectedTrainer?.isOnFloor;

  useEffect(() => {
    if (!isOpen) {
      setNotes('');
      setNotice(null);
      return;
    }
    const initial = selectedTrainerId || (trainers.length > 0 ? trainers[0].id : '');
    setTrainerId(initial);
    setNotes('');
    setNotice(null);
  }, [isOpen, selectedTrainerId, trainers]);

  const handleSubmitCheckIn = async (e: FormEvent) => {
    e.preventDefault();
    if (!trainerId) return;

    if (selectedTrainer?.status === 'inactive') {
      setNotice('Cannot check in an inactive trainer.');
      return;
    }

    try {
      setIsSubmitting(true);
      const success = await onCheckIn(trainerId, notes);
      if (success) {
        onClose();
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleInstantCheckOut = async () => {
    if (!activeSession) return;
    try {
      setIsSubmitting(true);
      const success = await onCheckOut(activeSession.id, notes || 'Floor shift ended');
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
      onSubmit={handleSubmitCheckIn}
      title="Trainer Floor Check-In"
      description="Record trainer daily attendance. Active on-floor sessions can be checked out directly."
      submitLabel={isAlreadyOnFloor ? 'Already Checked In' : 'Confirm Check In'}
      isSubmitting={isSubmitting}
      formNotice={notice}
    >
      <div className="space-y-4">
        {isAlreadyOnFloor && (
          <div className="mb-3">
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={handleInstantCheckOut}
              disabled={isSubmitting}
              leftIcon={<LogOut className="h-4 w-4" />}
            >
              Check Out Now
            </Button>
          </div>
        )}

        {/* Trainer Selector */}
        <FormSelect
          id="checkin-trainer-id"
          label="Select Trainer *"
          value={trainerId}
          onChange={(e) => setTrainerId(e.target.value)}
        >
          {trainers.map((t) => (
            <option key={t.id} value={t.id}>
              {t.full_name} ({t.specialization || 'General'}) —{' '}
              {t.isOnFloor ? 'ACTIVE ON FLOOR' : t.todaySession ? 'Completed Today' : 'Not In Today'}
            </option>
          ))}
        </FormSelect>

        {selectedTrainer && (
          <div className="p-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between rounded-lg">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 bg-slate-200 dark:bg-slate-700 flex items-center justify-center overflow-hidden rounded-lg">
                {selectedTrainer.photoSignedUrl ? (
                  <img
                    src={selectedTrainer.photoSignedUrl}
                    alt={selectedTrainer.full_name}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <User className="h-5 w-5 text-slate-400" />
                )}
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {selectedTrainer.full_name}
                </p>
                <p className="text-xs text-slate-500">
                  {selectedTrainer.specialization || 'General Fitness'} • {selectedTrainer.phone}
                </p>
              </div>
            </div>
            <span
              className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                selectedTrainer.isOnFloor
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
              }`}
            >
              {selectedTrainer.isOnFloor ? 'On Floor' : selectedTrainer.status}
            </span>
          </div>
        )}

        {/* Active Open Session Warning */}
        {isAlreadyOnFloor && activeSession && (
          <div className="p-3 bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/40 text-amber-800 dark:text-amber-300 text-xs flex items-start gap-2.5 rounded-lg">
            <Clock className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <div>
              <p className="font-semibold">Trainer is currently active on floor</p>
              <p className="mt-0.5 text-amber-700 dark:text-amber-400">
                Checked in today at{' '}
                <span className="font-mono-data font-semibold">
                  {formatTimeAmPm(activeSession.check_in_time)}
                </span>
                . Duplicate open sessions are prevented. You can record check-out when their shift concludes.
              </p>
            </div>
          </div>
        )}

        {/* Notes */}
        <FormTextarea
          id="checkin-notes"
          label="Attendance Notes (Shift, personal training notes, area coverage)"
          rows={2}
          placeholder="e.g. Morning personal training shift and floor supervision."
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
    </FormDialog>
  );
}
