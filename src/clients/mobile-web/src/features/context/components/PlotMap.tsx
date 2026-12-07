import React from 'react';
import { BoundaryScreen, type BoundaryScreenProps } from '../../mapping/boundary/BoundaryScreen';

/** The one door to the boundary screen (walk or draw), for the profile modal and the mapping screens. */
export const PlotMap: React.FC<BoundaryScreenProps> = (props) => (
    <BoundaryScreen {...props} />
);
