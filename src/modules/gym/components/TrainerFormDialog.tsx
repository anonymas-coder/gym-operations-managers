import { useEffect, useState, type FormEvent } from 'react';
import { Camera, Upload, X } from 'lucide-react';
import {
  Button,
  FormDialog,
  FormInput,
  FormSelect,
  FormTextarea,
} from '../../../components/ui';
import type { TrainerRecord, TrainerSalaryType, TrainerStatus } from '../../../core/types/database';
import { validateMemberPhotoFile } from '../../../core/services/storageService';
import { getTodayIsoDate } from '../utils/membershipCalculations';
import {
  validateTrainerPayload,
  type TrainerFormPayload,
} from '../utils/trainerCalculations';

interface TrainerFormDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (
    payload: TrainerFormPayload,
    photoFile?: File | null,
    removePhoto?: boolean
  ) => Promise<boolean>;
  initialTrainer?: TrainerRecord | null;
  initialPhotoSignedUrl?: string | null;
  currency?: string;
  externalError?: string | null;
}

const SPECIALIZATION_SUGGESTIONS = [
  'Strength & Conditioning',
  'Functional Training & CrossFit',
  'Bodybuilding & Hypertrophy',
  'Weight Loss & Cardio Conditioning',
  'Yoga & Flexibility',
  'Post-Rehab & Corrective Exercise',
  'Boxing & Combat Conditioning',
  'General Fitness & Calisthenics',
];

export function TrainerFormDialog({
  isOpen,
  onClose,
  onSubmit,
  initialTrainer,
  initialPhotoSignedUrl = null,
  currency = 'USD',
  externalError = null,
}: TrainerFormDialogProps) {
  const isEditing = Boolean(initialTrainer);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [specialization, setSpecialization] = useState('Strength & Conditioning');
  const [customSpecialization, setCustomSpecialization] = useState('');
  const [salaryType, setSalaryType] = useState<TrainerSalaryType>('fixed');
  const [salaryAmount, setSalaryAmount] = useState('0');
  const [joiningDate, setJoiningDate] = useState(getTodayIsoDate());
  const [status, setStatus] = useState<TrainerStatus>('active');
  const [notes, setNotes] = useState('');

  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);

  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setPhotoFile(null);
      setRemovePhoto(false);
      if (photoPreview && photoPreview.startsWith('blob:')) {
        URL.revokeObjectURL(photoPreview);
      }
      setPhotoPreview(null);
      return;
    }

    if (initialTrainer) {
      setFullName(initialTrainer.full_name);
      setPhone(initialTrainer.phone);
      setEmail(initialTrainer.email || '');
      if (SPECIALIZATION_SUGGESTIONS.includes(initialTrainer.specialization || '')) {
        setSpecialization(initialTrainer.specialization || 'Strength & Conditioning');
        setCustomSpecialization('');
      } else {
        setSpecialization('other');
        setCustomSpecialization(initialTrainer.specialization || '');
      }
      setSalaryType(initialTrainer.salary_type);
      setSalaryAmount(String(initialTrainer.salary_amount));
      setJoiningDate(initialTrainer.joining_date);
      setStatus(initialTrainer.status);
      setNotes(initialTrainer.notes || '');
      setPhotoPreview(initialPhotoSignedUrl || null);
      setRemovePhoto(false);
    } else {
      setFullName('');
      setPhone('');
      setEmail('');
      setSpecialization('Strength & Conditioning');
      setCustomSpecialization('');
      setSalaryType('fixed');
      setSalaryAmount('0');
      setJoiningDate(getTodayIsoDate());
      setStatus('active');
      setNotes('');
      setPhotoPreview(null);
      setRemovePhoto(false);
    }
    setErrors({});
  }, [isOpen, initialTrainer, initialPhotoSignedUrl]);

  const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const validation = validateMemberPhotoFile(file);
    if (validation) {
      setErrors((prev) => ({ ...prev, photo: validation }));
      return;
    }

    setErrors((prev) => ({ ...prev, photo: null }));
    setPhotoFile(file);
    setRemovePhoto(false);
    const objectUrl = URL.createObjectURL(file);
    setPhotoPreview(objectUrl);
  };

  const handleRemovePhoto = () => {
    setPhotoFile(null);
    if (photoPreview && photoPreview.startsWith('blob:')) {
      URL.revokeObjectURL(photoPreview);
    }
    setPhotoPreview(null);
    setRemovePhoto(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrors({});

    const finalSpecialization =
      specialization === 'other'
        ? customSpecialization.trim() || 'General Fitness'
        : specialization;

    const parsedSalary = Number.parseFloat(salaryAmount);
    if (Number.isNaN(parsedSalary) || parsedSalary < 0) {
      setErrors({ salaryAmount: 'Please enter a valid salary amount.' });
      return;
    }

    const payload: TrainerFormPayload = {
      full_name: fullName.trim(),
      phone: phone.trim(),
      email: email.trim() || null,
      specialization: finalSpecialization,
      salary_type: salaryType,
      salary_amount: parsedSalary,
      joining_date: joiningDate,
      status,
      notes: notes.trim() || null,
    };

    const validationError = validateTrainerPayload(payload);
    if (validationError) {
      setErrors({ form: validationError });
      return;
    }

    try {
      setIsSubmitting(true);
      const success = await onSubmit(payload, photoFile, removePhoto);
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
      title={isEditing ? 'Edit Trainer' : 'Add New Trainer'}
      description="Register certified gym trainers, define salary structures, and manage employment status."
      submitLabel={isEditing ? 'Save Changes' : 'Create Trainer'}
      isSubmitting={isSubmitting}
    >
      <div className="space-y-4">
        {(errors.form || externalError) && (
          <div
            role="alert"
            className="p-3 text-xs bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-400 border border-red-200 dark:border-red-900/50 rounded-lg"
          >
            {errors.form || externalError}
          </div>
        )}

        {/* Photo Upload */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
            Trainer Photo
          </label>
          <div className="flex items-center gap-4">
            <div className="relative h-16 w-16 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center overflow-hidden rounded-xl">
              {photoPreview ? (
                <img
                  src={photoPreview}
                  alt="Trainer preview"
                  className="h-full w-full object-cover"
                />
              ) : (
                <Camera className="h-6 w-6 text-slate-400" />
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-2">
                <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg">
                  <Upload className="h-3.5 w-3.5" />
                  Upload Photo
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={handlePhotoChange}
                  />
                </label>
                {photoPreview && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleRemovePhoto}
                    leftIcon={<X className="h-3.5 w-3.5" />}
                  >
                    Remove
                  </Button>
                )}
              </div>
              {errors.photo && <p className="text-xs text-red-600">{errors.photo}</p>}
            </div>
          </div>
        </div>

        {/* Full Name & Phone */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormInput
            id="trainer-full-name"
            label="Full Name *"
            placeholder="Morgan Vance"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            required
          />
          <FormInput
            id="trainer-phone"
            label="Phone Number *"
            placeholder="+1 (555) 019-2834"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            required
          />
        </div>

        {/* Email & Specialization */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormInput
            id="trainer-email"
            label="Email Address"
            type="email"
            placeholder="morgan@yourgym.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={errors.email}
          />
          <FormSelect
            id="trainer-specialization"
            label="Specialization"
            value={specialization}
            onChange={(e) => setSpecialization(e.target.value)}
          >
            {SPECIALIZATION_SUGGESTIONS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
            <option value="other">Other / Custom Specialization</option>
          </FormSelect>
        </div>

        {specialization === 'other' && (
          <FormInput
            id="trainer-custom-specialization"
            label="Custom Specialization *"
            placeholder="e.g. Olympic Weightlifting, Pilates"
            value={customSpecialization}
            onChange={(e) => setCustomSpecialization(e.target.value)}
            required
          />
        )}

        {/* Salary Type and Amount */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormSelect
            id="trainer-salary-type"
            label="Salary Type *"
            value={salaryType}
            onChange={(e) => setSalaryType(e.target.value as TrainerSalaryType)}
          >
            <option value="fixed">Fixed Monthly Salary</option>
            <option value="hourly">Hourly Rate</option>
            <option value="commission">Commission Only</option>
            <option value="hybrid">Hybrid (Base + Commission)</option>
          </FormSelect>
          <FormInput
            id="trainer-salary-amount"
            label={`Salary Amount (${currency}) *`}
            type="number"
            min="0"
            step="any"
            placeholder="50000"
            value={salaryAmount}
            onChange={(e) => setSalaryAmount(e.target.value)}
            error={errors.salaryAmount}
            required
          />
        </div>

        {/* Joining Date and Status */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormInput
            id="trainer-joining-date"
            label="Joining Date *"
            type="date"
            value={joiningDate}
            onChange={(e) => setJoiningDate(e.target.value)}
            required
          />
          <FormSelect
            id="trainer-status"
            label="Employment Status *"
            value={status}
            onChange={(e) => setStatus(e.target.value as TrainerStatus)}
          >
            <option value="active">Active Staff</option>
            <option value="on_leave">On Leave</option>
            <option value="inactive">Inactive / Former</option>
          </FormSelect>
        </div>

        {/* Notes */}
        <FormTextarea
          id="trainer-notes"
          label="Internal Notes (Certifications, schedule, bio)"
          rows={3}
          placeholder="ACE Certified Personal Trainer, CPR/AED verified, specializes in hypertrophy training."
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
    </FormDialog>
  );
}
