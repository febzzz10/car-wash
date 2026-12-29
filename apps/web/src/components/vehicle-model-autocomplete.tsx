import type { VehicleType } from "@washpro/contracts";
import { useCallback, useMemo } from "react";

import {
  getModelsForMake,
  isRemoteModelCompatible,
} from "../data/indian-vehicles";
import VehicleAttributeAutocomplete, {
  type AutocompleteSuggestion,
} from "./vehicle-attribute-autocomplete";

interface VehicleModelAutocompleteProps {
  readonly "aria-describedby"?: string;
  readonly className?: string;
  readonly defaultValue?: string;
  readonly disabled?: boolean;
  readonly make?: string;
  readonly maxLength?: number;
  readonly name: string;
  readonly onBlur?: () => void;
  readonly onChange?: (value: string) => void;
  readonly placeholder?: string;
  readonly required?: boolean;
  readonly value?: string;
  readonly vehicleType?: VehicleType | "";
}

export default function VehicleModelAutocomplete({
  make,
  vehicleType,
  ...props
}: VehicleModelAutocompleteProps) {
  const localSuggestions = useMemo<readonly AutocompleteSuggestion[]>(
    () => getModelsForMake(vehicleType, make).map((name) => ({ name })),
    [vehicleType, make],
  );
  const filterRemoteSuggestion = useCallback(
    (item: AutocompleteSuggestion) =>
      isRemoteModelCompatible(item.name, vehicleType, make),
    [vehicleType, make],
  );

  return (
    <VehicleAttributeAutocomplete
      {...props}
      endpoint="/vehicle-models"
      filterRemoteSuggestion={filterRemoteSuggestion}
      localSuggestions={localSuggestions}
    />
  );
}
