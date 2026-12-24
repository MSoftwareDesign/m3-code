cask "m3-code" do
  version "0.1.45"
  sha256 "43d4d8a81d72504e1ac1d9b3d803959d484f3c864561fa2e281fef31141784fd"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
