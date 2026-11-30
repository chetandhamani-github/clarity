package com.clarity.device.service;

import com.clarity.device.dto.DeviceRegistrationRequest;
import com.clarity.device.dto.DeviceRegistrationResponse;
import com.clarity.device.dto.DeviceStatusResponse;

public interface DeviceService {

    DeviceRegistrationResponse registerDevice(DeviceRegistrationRequest request);

    default DeviceRegistrationResponse registerDevice(DeviceRegistrationRequest request, String authHeader) {
        return registerDevice(request);
    }

    DeviceStatusResponse getDeviceStatus(String installationId);

    default DeviceStatusResponse getDeviceStatus(String installationId, String deviceKey) {
        return getDeviceStatus(installationId);
    }
}
