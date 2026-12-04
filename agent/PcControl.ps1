$ErrorActionPreference = 'Stop'

$source = @'
using System;
using System.Runtime.InteropServices;

public static class PcAudio
{
    private enum EDataFlow { Render = 0, Capture = 1 }
    private enum ERole { Console = 0, Multimedia = 1 }

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    private class MMDeviceEnumerator { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(EDataFlow dataFlow, int stateMask, out IntPtr devices);
        [PreserveSig] int GetDefaultAudioEndpoint(EDataFlow dataFlow, ERole role, out IMMDevice device);
        [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice device);
        [PreserveSig] int RegisterEndpointNotificationCallback(IntPtr client);
        [PreserveSig] int UnregisterEndpointNotificationCallback(IntPtr client);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
        [PreserveSig] int OpenPropertyStore(int access, out IntPtr properties);
        [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
        [PreserveSig] int GetState(out int state);
    }

    [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioEndpointVolume
    {
        [PreserveSig] int RegisterControlChangeNotify(IntPtr notify);
        [PreserveSig] int UnregisterControlChangeNotify(IntPtr notify);
        [PreserveSig] int GetChannelCount(out uint count);
        [PreserveSig] int SetMasterVolumeLevel(float level, ref Guid context);
        [PreserveSig] int SetMasterVolumeLevelScalar(float level, ref Guid context);
        [PreserveSig] int GetMasterVolumeLevel(out float level);
        [PreserveSig] int GetMasterVolumeLevelScalar(out float level);
        [PreserveSig] int SetChannelVolumeLevel(uint channel, float level, ref Guid context);
        [PreserveSig] int SetChannelVolumeLevelScalar(uint channel, float level, ref Guid context);
        [PreserveSig] int GetChannelVolumeLevel(uint channel, out float level);
        [PreserveSig] int GetChannelVolumeLevelScalar(uint channel, out float level);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
        [PreserveSig] int GetVolumeStepInfo(out uint step, out uint stepCount);
        [PreserveSig] int VolumeStepUp(ref Guid context);
        [PreserveSig] int VolumeStepDown(ref Guid context);
        [PreserveSig] int QueryHardwareSupport(out uint mask);
        [PreserveSig] int GetVolumeRange(out float min, out float max, out float increment);
    }

    [DllImport("user32.dll")]
    private static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extraInfo);

    private static IAudioEndpointVolume Endpoint(EDataFlow flow)
    {
        IMMDeviceEnumerator enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumerator());
        IMMDevice device;
        int hr = enumerator.GetDefaultAudioEndpoint(flow, ERole.Multimedia, out device);
        if (hr != 0) Marshal.ThrowExceptionForHR(hr);
        Guid iid = typeof(IAudioEndpointVolume).GUID;
        object activated;
        hr = device.Activate(ref iid, 23, IntPtr.Zero, out activated);
        if (hr != 0) Marshal.ThrowExceptionForHR(hr);
        return (IAudioEndpointVolume)activated;
    }

    public static int RenderVolume()
    {
        float level;
        Marshal.ThrowExceptionForHR(Endpoint(EDataFlow.Render).GetMasterVolumeLevelScalar(out level));
        return (int)Math.Round(level * 100);
    }

    public static bool RenderMuted()
    {
        bool muted;
        Marshal.ThrowExceptionForHR(Endpoint(EDataFlow.Render).GetMute(out muted));
        return muted;
    }

    public static void SetRenderVolume(int percent)
    {
        if (percent < 0) percent = 0;
        if (percent > 100) percent = 100;
        Guid context = Guid.Empty;
        Marshal.ThrowExceptionForHR(Endpoint(EDataFlow.Render).SetMasterVolumeLevelScalar(percent / 100f, ref context));
    }

    public static void ToggleRenderMute()
    {
        bool muted;
        IAudioEndpointVolume endpoint = Endpoint(EDataFlow.Render);
        Marshal.ThrowExceptionForHR(endpoint.GetMute(out muted));
        Guid context = Guid.Empty;
        Marshal.ThrowExceptionForHR(endpoint.SetMute(!muted, ref context));
    }

    public static int CaptureVolume()
    {
        float level;
        Marshal.ThrowExceptionForHR(Endpoint(EDataFlow.Capture).GetMasterVolumeLevelScalar(out level));
        return (int)Math.Round(level * 100);
    }

    public static bool CaptureMuted()
    {
        bool muted;
        Marshal.ThrowExceptionForHR(Endpoint(EDataFlow.Capture).GetMute(out muted));
        return muted;
    }

    public static void ToggleCaptureMute()
    {
        bool muted;
        IAudioEndpointVolume endpoint = Endpoint(EDataFlow.Capture);
        Marshal.ThrowExceptionForHR(endpoint.GetMute(out muted));
        Guid context = Guid.Empty;
        Marshal.ThrowExceptionForHR(endpoint.SetMute(!muted, ref context));
    }

    public static void PressKey(int key)
    {
        keybd_event((byte)key, 0, 0, UIntPtr.Zero);
        keybd_event((byte)key, 0, 2, UIntPtr.Zero);
    }
}
'@

Add-Type -TypeDefinition $source -Language CSharp

function Write-Reply($value) {
    $json = $value | ConvertTo-Json -Compress -Depth 5
    [Console]::Out.WriteLine($json)
    [Console]::Out.Flush()
}

function Get-State {
    $state = @{
        volume = [PcAudio]::RenderVolume()
        muted = [PcAudio]::RenderMuted()
        micAvailable = $true
        micMuted = $false
        micVolume = 0
    }
    try {
        $state.micMuted = [PcAudio]::CaptureMuted()
        $state.micVolume = [PcAudio]::CaptureVolume()
    } catch {
        $state.micAvailable = $false
    }
    return $state
}

while ($null -ne ($line = [Console]::In.ReadLine())) {
    $id = $null
    try {
        $request = $line | ConvertFrom-Json
        $id = $request.id
        switch ($request.cmd) {
            'state' {
                Write-Reply @{ id = $id; ok = $true; state = (Get-State) }
            }
            'volume.up' {
                [PcAudio]::PressKey(0xAF)
                Start-Sleep -Milliseconds 60
                Write-Reply @{ id = $id; ok = $true; state = (Get-State) }
            }
            'volume.down' {
                [PcAudio]::PressKey(0xAE)
                Start-Sleep -Milliseconds 60
                Write-Reply @{ id = $id; ok = $true; state = (Get-State) }
            }
            'volume.set' {
                [PcAudio]::SetRenderVolume([int]$request.value)
                Write-Reply @{ id = $id; ok = $true; state = (Get-State) }
            }
            'volume.mute' {
                [PcAudio]::ToggleRenderMute()
                Write-Reply @{ id = $id; ok = $true; state = (Get-State) }
            }
            'mic.toggle' {
                [PcAudio]::ToggleCaptureMute()
                Write-Reply @{ id = $id; ok = $true; state = (Get-State) }
            }
            'media.playPause' {
                [PcAudio]::PressKey(0xB3)
                Write-Reply @{ id = $id; ok = $true }
            }
            'media.next' {
                [PcAudio]::PressKey(0xB0)
                Write-Reply @{ id = $id; ok = $true }
            }
            'media.previous' {
                [PcAudio]::PressKey(0xB1)
                Write-Reply @{ id = $id; ok = $true }
            }
            default {
                Write-Reply @{ id = $id; ok = $false; error = "Неизвестная команда: $($request.cmd)" }
            }
        }
    } catch {
        Write-Reply @{ id = $id; ok = $false; error = $_.Exception.Message }
    }
}