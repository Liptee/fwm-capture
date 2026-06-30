import numpy as np

from hs import load_hsi, save_hsi
from hs import hsbuilder
from hs.build_hsi.builder_params import TriangleBuildAlgParams, BuildUAVParams, HyperDevice, BuildParams, ROI


from matplotlib import pyplot as plt

if __name__ == "__main__":

    roi = ROI(top_left=(0, 100),
              bottom_right=(2048, 220))

    hd = HyperDevice(tangent=0,
                     pitch=0.3,
                     flip_wavelengths=False,
                     frame_orientation='h',
                     distortion_coefficients=None,
                     wavelengths=np.linspace(400, 1000, 120).astype(int).tolist(),
                     rotation_angle=None,
                     roi=roi)

    mock_build_metadata = BuildParams(hyper_device_params=hd)

    hsb = hsbuilder(path_to_hs_source="./test_data/build/source/uav_flight/example.avi",
                    source_data_type='video',
                    build_params=mock_build_metadata)

    hsb.build_hsi()
    builded_hsi = hsb.get_hsi()

    print(builded_hsi.shape)

    save_hsi(path="./results/result_hsi.tiff",
             metadata_ext="hdr",
             hsi=builded_hsi)

    plt.imshow(builded_hsi[20], cmap='gray')
    plt.show()
    print(builded_hsi.wavelengths)
