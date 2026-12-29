import type { VehicleType } from "@washpro/contracts";
import { useCallback, useMemo } from "react";

import {
  getMakesForVehicleType,
  isRemoteMakeCompatible,
} from "../data/indian-vehicles";
import VehicleAttributeAutocomplete, {
  type AutocompleteSuggestion,
} from "./vehicle-attribute-autocomplete";

interface VehicleMakeAutocompleteProps {
  readonly "aria-describedby"?: string;
  readonly className?: string;
  readonly defaultValue?: string;
  readonly disabled?: boolean;
  readonly maxLength?: number;
  readonly name: string;
  readonly onBlur?: () => void;
  readonly onChange?: (value: string) => void;
  readonly placeholder?: string;
  readonly required?: boolean;
  readonly value?: string;
  readonly vehicleType?: VehicleType | "";
}

export default function VehicleMakeAutocomplete({
  vehicleType,
  ...props
}: VehicleMakeAutocompleteProps) {
  const localSuggestions = useMemo<readonly AutocompleteSuggestion[]>(
    () => getMakesForVehicleType(vehicleType).map((name) => ({ name })),
    [vehicleType],
  );
  const filterRemoteSuggestion = useCallback(
    (item: AutocompleteSuggestion) =>
      isRemoteMakeCompatible(item.name, vehicleType),
    [vehicleType],
  );

  return (
    <VehicleAttributeAutocomplete
      {...props}
      endpoint="/vehicle-makes"
      filterRemoteSuggestion={filterRemoteSuggestion}
      localSuggestions={localSuggestions}
    />
  );
}
