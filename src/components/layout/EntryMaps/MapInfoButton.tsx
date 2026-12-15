import React from 'react';
import { Button, Dialog, DialogTrigger, Heading, Link, Popover } from 'react-aria-components';
import { layersConfig } from 'geoConfigExporter';
import { STAC_BASE_PATH, type StacItem } from 'services/StacService';
import { mapUnit } from 'utils/layerEntries';
import { resolutionText } from 'utils/mapLines';
import styles from './EntryMaps.module.scss';

interface MapInfoButtonProps {
  layerId: string;
  name: string;
  /** STAC record of the version shown, undefined while it loads. */
  item: StacItem | null | undefined;
  stacPath?: string;
}

/** What the STAC record of a map tells, with its quality note and a link to the record. */
export const MapInfoButton: React.FC<MapInfoButtonProps> = ({ layerId, name, item, stacPath }) => {
  const config = layersConfig.layers[layerId];
  const properties = item?.properties;
  const note = (properties?.['lri:quality_note_short'] ?? properties?.['lri:quality_note']) as string | undefined;
  const facts: [string, string | undefined][] = [
    ['Mission', properties?.mission],
    ['Instrument', properties?.instruments?.[0]],
    ['Covers', config?.region ?? 'Whole Moon'],
    ['Resolution', resolutionText(item)],
    ['Unit', config && mapUnit(config)],
    ['Type', properties?.['lri:role']],
  ];

  return (
    <DialogTrigger>
      <Button className={styles.info} aria-label={`About ${name}`}>
        <span className="material-symbols-outlined" aria-hidden="true">info</span>
      </Button>
      <Popover placement="end top" className={styles.about}>
        <Dialog className={styles.aboutDialog}>
          <Heading slot="title" className={styles.aboutTitle}>{name}</Heading>
          <dl className={styles.facts}>
            {facts.filter(([, value]) => value).map(([label, value]) => (
              <React.Fragment key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </React.Fragment>
            ))}
          </dl>
          {note && <p className={styles.note}>{note}</p>}
          {stacPath && (
            <Link href={`${STAC_BASE_PATH}/${stacPath}`} target="_blank" rel="noreferrer" className={styles.record}>
              STAC record
              <span className="material-symbols-outlined" aria-hidden="true">open_in_new</span>
            </Link>
          )}
        </Dialog>
      </Popover>
    </DialogTrigger>
  );
};
