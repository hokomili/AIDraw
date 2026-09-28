import { ConfirmedNumberInput, type ConfirmedNumberInputProps } from './ConfirmedNumberInput';

export function InspectorNumberInput(props: Omit<ConfirmedNumberInputProps, 'step'>) {
  return <ConfirmedNumberInput {...props} step="any" />;
}
