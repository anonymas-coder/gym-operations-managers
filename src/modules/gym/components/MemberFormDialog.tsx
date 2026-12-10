import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { ImagePlus, Trash2, User } from 'lucide-react';
import {
  Button,
  FormDialog,
  FormInput,
  FormSelect,
  FormTextarea,
} from '../../../components/ui';
import { validateMemberPhotoFile } from '../../../core/services/storageService';
import type {
  GymMemberRecord,
  MemberAccountStatus,
  MemberGender,
} from '../../../core/types/database';
import {
  memberService,
  validateMemberPayload,
  type MemberFormPayload,
} from '../services/memberService';
import { getTodayIsoDate } from '../utils/membershipCalculations';

interface MemberFormDialogProps {
  isOpen: boolean;
  onClose: () => void;
  organizationId: string;
  initialMember?: GymMemberRecord | null;
  initialPhotoSignedUrl?: string | null;
  onSaved: (member: GymMemberRecord) => void;
}

export function MemberFormDialog({
  isOpen,
  onClose,
  organizationId,
  initialMember = null,
  initialPhotoSignedUrl = null,
  onSaved,
}: MemberFormDialogProps) {
  const isEditing = Boolean(initialMember);

  const [fullName, setFullName] = useState('');
  const [memberCode, setMemberCode] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [gender, setGender] = useState<string>('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [joiningDate, setJoiningDate] = useState(getTodayIsoDate());
  const [status, setStatus] = useState<MemberAccountStatus>('active');
  const [emergencyContact, setEmergencyContact] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');

  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [removeExistingPhoto, setRemoveExistingPhoto] = useState(false);

  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;

    if (initialMember) {
      setFullName(initialMember.full_name);
      setMemberCode(initialMember.member_code ?? '');
      setPhone(initialMember.phone);
      setEmail(initialMember.email ?? '');
      setGender(initialMember.gender ?? '');
      setDateOfBirth(initialMember.date_of_birth ?? '');
      setJoiningDate(initialMember.joining_date);
      setStatus(initialMember.status ?? 'active');
      setEmergencyContact(initialMember.emergency_contact ?? '');
      setAddress(initialMember.address ?? '');
      setNotes(initialMember.notes ?? '');
      setPhotoPreviewUrl(initialPhotoSignedUrl ?? null);
    } else {
      setFullName('');
      setMemberCode('');
      setPhone('');
      setEmail('');
      setGender('');
      setDateOfBirth('');
      setJoiningDate(getTodayIsoDate());
      setStatus('active');
      setEmergencyContact('');
      setAddress('');
      setNotes('');
      setPhotoPreviewUrl(null);
    }

    setPhotoFile(null);
    setRemoveExistingPhoto(false);
    setFormError(null);
    setIsSubmitting(false);
  }, [isOpen, initialMember, initialPhotoSignedUrl]);

  useEffect(() => {
    return () => {
      if (photoPreviewUrl && photoPreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(photoPreviewUrl);
      }
    };
  }, [photoPreviewUrl]);

  const handlePhotoChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const validationError = validateMemberPhotoFile(file);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    if (photoPreviewUrl && photoPreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(photoPreviewUrl);
    }

    setFormError(null);
    setPhotoFile(file);
    setRemoveExistingPhoto(false);
    setPhotoPreviewUrl(URL.createObjectURL(file));
  };

  const handleClearPhoto = () => {
    if (photoPreviewUrl && photoPreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(photoPreviewUrl);
    }
    setPhotoFile(null);
    setPhotoPreviewUrl(null);
    if (initialMember?.photo_url) {
      setRemoveExistingPhoto(true);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);

    const payload: MemberFormPayload = {
      full_name: fullName,
      member_code: memberCode.trim() ? memberCode.trim().toUpperCase() : null,
      phone,
      email: email.trim() || null,
      gender: (gender || null) as MemberGender | null,
      date_of_birth: dateOfBirth || null,
      address: address.trim() || null,
      emergency_contact: emergencyContact.trim() || null,
      joining_date: joiningDate,
      status,
      notes: notes.trim() || null,
    };

    const validationError = validateMemberPayload(payload);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setIsSubmitting(true);
    const result =
      isEditing && initialMember
        ? await memberService.updateMember(organizationId, initialMember.id, payload, {
            photoFile,
            removePhoto: removeExistingPhoto,
            previousPhotoPath: initialMember.photo_url,
          })
        : await memberService.createMember(organizationId, payload, photoFile);
    setIsSubmitting(false);

    if (!result.ok || !result.data) {
      setFormError(result.error?.message || 'Unable to save member record.');
      return;
    }

    onSaved(result.data);
    onClose();
  };

  return (
    <FormDialog
      isOpen={isOpen}
      onClose={onClose}
      onSubmit={handleSubmit}
      title={isEditing ? 'Edit Member Details' : 'Register New Member'}
      description={
        isEditing
          ? 'Update member contact details, photo, and account status.'
          : 'Create a new member profile. Member ID is auto-generated if left blank.'
      }
      submitLabel={isEditing ? 'Save Changes' : 'Create Member'}
      isSubmitting={isSubmitting}
      formError={formError}
      maxWidthClass="max-w-2xl"
    >
      <div className="flex flex-col sm:flex-row sm:items-center gap-4 pb-3 border-b border-slate-100 dark:border-slate-800">
        <div className="h-16 w-16 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 overflow-hidden flex items-center justify-center shrink-0">
          {photoPreviewUrl ? (
            <img
              src={photoPreviewUrl}
              alt="Member preview"
              className="h-full w-full object-cover"
            />
          ) : (
            <User className="h-7 w-7 text-slate-400" aria-hidden="true" />
          )}
        </div>
        <div className="flex-1 min-w-0 space-y-1.5">
          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
            Member Photo (Private Storage)
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            JPEG, PNG, or WebP up to 5 MB. Stored securely inside your gym folder.
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer">
              <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{photoPreviewUrl ? 'Change Photo' : 'Upload Photo'}</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handlePhotoChange}
                className="sr-only"
              />
            </label>
            {photoPreviewUrl ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                onClick={handleClearPhoto}
              >
                Remove
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <FormInput
          id="member-full-name"
          label="Full Name *"
          placeholder="Alex Rivera"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          required
        />
        <FormInput
          id="member-code"
          label="Member ID"
          placeholder="Auto-generated (e.g., MEM-1001)"
          value={memberCode}
          onChange={(e) => setMemberCode(e.target.value)}
          hint="Optional custom ID. Unique within your gym."
        />
        <FormInput
          id="member-phone"
          label="Phone Number *"
          placeholder="+1 555 234 5678"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          required
        />
        <FormInput
          id="member-email"
          label="Email Address"
          type="email"
          placeholder="alex@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <FormSelect
          id="member-gender"
          label="Gender"
          value={gender}
          onChange={(e) => setGender(e.target.value)}
        >
          <option value="">Not specified</option>
          <option value="male">Male</option>
          <option value="female">Female</option>
          <option value="other">Other</option>
          <option value="prefer_not_to_say">Prefer not to say</option>
        </FormSelect>
        <FormInput
          id="member-dob"
          label="Date of Birth"
          type="date"
          value={dateOfBirth}
          onChange={(e) => setDateOfBirth(e.target.value)}
        />
        <FormInput
          id="member-joining-date"
          label="Joining Date *"
          type="date"
          value={joiningDate}
          onChange={(e) => setJoiningDate(e.target.value)}
          required
        />
        <FormSelect
          id="member-status"
          label="Account Status"
          value={status}
          onChange={(e) => setStatus(e.target.value as MemberAccountStatus)}
        >
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </FormSelect>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <FormInput
          id="member-emergency-contact"
          label="Emergency Contact"
          placeholder="Name & Phone"
          value={emergencyContact}
          onChange={(e) => setEmergencyContact(e.target.value)}
        />
        <FormInput
          id="member-address"
          label="Address"
          placeholder="Street, City"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
      </div>

      <FormTextarea
        id="member-notes"
        label="Notes"
        placeholder="Medical considerations, fitness goals, or onboarding notes..."
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
      />
    </FormDialog>
  );
}
