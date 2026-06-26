/**
 * In-browser unsupervised anomaly detection with TensorFlow.js.
 *
 * APPROACH: train a small autoencoder on the normalized seismicity feature
 * vectors of all active grid cells. An autoencoder learns to compress and
 * reconstruct its inputs; it reconstructs *common* patterns well and *unusual*
 * ones poorly. The per-cell reconstruction error therefore becomes an
 * unsupervised "how unusual is this region's current seismicity" score.
 *
 * This is genuine ML — real training, real inference, entirely client-side,
 * no server and no pretrained file. It is explicitly NOT prediction: a high
 * anomaly score means a region's recent statistics stand out from the global
 * norm right now, which is a research signal, not a forecast of a future quake.
 *
 * TF.js is dynamically imported so its ~1MB bundle only loads when a scan runs.
 */

import { normalize, type CellFeatures } from "./features";

export interface AnomalyResult extends CellFeatures {
  /** reconstruction error, normalized to 0..1 across the scanned cells */
  score: number;
  rawError: number;
}

export interface ScanProgress {
  epoch: number;
  totalEpochs: number;
  loss: number;
}

const EPOCHS = 60;

export async function runAnomalyScan(
  cells: CellFeatures[],
  onProgress?: (p: ScanProgress) => void,
): Promise<AnomalyResult[]> {
  if (cells.length < 8) {
    throw new Error("Not enough active regions to train (need ≥ 8).");
  }

  const tf = await import("@tensorflow/tfjs");

  const { data } = normalize(cells.map((c) => c.vector));
  const dim = data[0].length;
  const xs = tf.tensor2d(data);

  // Compact autoencoder: dim → 4 → 2 → 4 → dim
  const model = tf.sequential();
  model.add(tf.layers.dense({ inputShape: [dim], units: 4, activation: "tanh" }));
  model.add(tf.layers.dense({ units: 2, activation: "tanh" }));
  model.add(tf.layers.dense({ units: 4, activation: "tanh" }));
  model.add(tf.layers.dense({ units: dim, activation: "linear" }));
  model.compile({ optimizer: tf.train.adam(0.05), loss: "meanSquaredError" });

  await model.fit(xs, xs, {
    epochs: EPOCHS,
    batchSize: Math.min(32, data.length),
    shuffle: true,
    verbose: 0,
    callbacks: {
      onEpochEnd: (epoch, logs) => {
        onProgress?.({
          epoch: epoch + 1,
          totalEpochs: EPOCHS,
          loss: (logs?.loss as number) ?? 0,
        });
      },
    },
  });

  // Per-row reconstruction error.
  const recon = model.predict(xs) as import("@tensorflow/tfjs").Tensor2D;
  const errTensor = tf.losses.meanSquaredError(xs, recon, undefined, tf.Reduction.NONE);
  // meanSquaredError with NONE reduces the last axis already → shape [n]
  const errors = Array.from(await errTensor.data());

  xs.dispose();
  recon.dispose();
  errTensor.dispose();
  model.dispose();

  const min = Math.min(...errors);
  const max = Math.max(...errors);
  const span = max - min || 1;

  return cells
    .map((c, i) => ({
      ...c,
      rawError: errors[i],
      score: (errors[i] - min) / span,
    }))
    .sort((a, b) => b.score - a.score);
}
